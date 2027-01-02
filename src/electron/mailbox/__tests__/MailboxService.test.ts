type MailboxServiceHooks = {
  normalizeImapThreads: MailboxService["normalizeImapThreads"];
  normalizeGmailThread: MailboxService["normalizeGmailThread"];
  upsertThread: MailboxService["upsertThread"];
};
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES } from "../../../shared/microsoft-email";

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const Database = module.default;
      const probe = new Database(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

// Cold transforms of the mailbox dependency graph can take longer than a fixture
// hook's deadline. Load modules during collection so a timed-out import cannot
// resume after the next test has replaced the shared fixture db/tmpDir variables.
// Keep import-time initialization inside a synthetic profile too.
const dependencies = await (async () => {
  if (!nativeSqliteAvailable) return null;
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-mailbox-import-"));
  const previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
  process.env.COWORK_USER_DATA_DIR = importDir;
  try {
    return await Promise.all([
      import("../../database/schema"),
      import("../MailboxService"),
      import("../../control-plane/ControlPlaneCoreService"),
      import("../../agents/AgentRoleRepository"),
    ]);
  } finally {
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(importDir, { recursive: true, force: true });
  }
})();

describeWithSqlite("MailboxService", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../../database/schema").DatabaseManager;
  let service: import("../MailboxService").MailboxService;
  let db: ReturnType<import("../../database/schema").DatabaseManager["getDatabase"]>;
  let core: import("../../control-plane/ControlPlaneCoreService").ControlPlaneCoreService;
  let agentRoleRepo: import("../../agents/AgentRoleRepository").AgentRoleStore;

  const now = Date.now();

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-mailbox-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;

    const [
      { DatabaseManager },
      { MailboxService },
      { ControlPlaneCoreService },
      { AgentRoleStore: AgentRoleRepository },
    ] = dependencies!;

    manager = new DatabaseManager();
    db = manager.getDatabase();
    service = new MailboxService(db);
    core = new ControlPlaneCoreService(db);
    agentRoleRepo = new AgentRoleRepository(db);

    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail:test@example.com",
      "gmail",
      "test@example.com",
      "Test User",
      "connected",
      JSON.stringify(["threads", "drafts"]),
      null,
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:alpha",
      "gmail:test@example.com",
      "alpha",
      "gmail",
      "Q2 launch review",
      "Can you send the revised launch plan by tomorrow and propose times?",
      JSON.stringify([{ email: "alex@acme.com", name: "Alex" }]),
      JSON.stringify(["IMPORTANT"]),
      "priority",
      82,
      76,
      1,
      1,
      0,
      0,
      1,
      2,
      now - 2 * 60 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:alpha",
      "m-1",
      "incoming",
      "Alex",
      "alex@acme.com",
      JSON.stringify([{ email: "test@example.com", name: "Test User" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Q2 launch review",
      "Need revised plan",
      "Can you send the revised launch plan by tomorrow? Please also propose two meeting times for the review.",
      now - 2 * 60 * 60 * 1000,
      1,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:alpha",
      "m-2",
      "outgoing",
      "Test User",
      "test@example.com",
      JSON.stringify([{ email: "alex@acme.com", name: "Alex" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Re: Q2 launch review",
      "Working on it",
      "Hi Alex,\nI am working on the revised plan now.\n\nThanks,",
      now - 90 * 60 * 1000,
      0,
      JSON.stringify({}),
      now,
      now,
    );
  });

  afterEach(() => {
    manager?.close();
    if (previousUserDataDir === undefined) {
      delete process.env.COWORK_USER_DATA_DIR;
    } else {
      process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("summarizes threads, extracts commitments, and reports queue counts", async () => {
    const summary = await service.summarizeThread("gmail-thread:alpha");
    expect(summary?.summary).toContain("Can you send the revised launch plan");
    expect(summary?.suggestedNextAction).toBe("Draft a reply");

    const summaryRow = db
      .prepare("SELECT summary_text FROM mailbox_summaries WHERE thread_id = ?")
      .get("gmail-thread:alpha") as { summary_text: string };
    expect(summaryRow.summary_text.startsWith("mbox:")).toBe(true);

    const commitments = await service.extractCommitments("gmail-thread:alpha");
    expect(commitments.length).toBeGreaterThan(0);
    expect(commitments[0]?.title.toLowerCase()).toContain("revised launch plan");

    const commitmentRow = db
      .prepare("SELECT source_excerpt FROM mailbox_commitments WHERE thread_id = ? LIMIT 1")
      .get("gmail-thread:alpha") as { source_excerpt: string };
    expect(commitmentRow.source_excerpt.startsWith("mbox:")).toBe(true);

    const followups = await service.reviewBulkAction({ type: "follow_up", limit: 10 });
    expect(followups.count).toBeGreaterThan(0);
    expect(followups.proposals[0]?.threadId).toBe("gmail-thread:alpha");

    const detail = await service.getThread("gmail-thread:alpha");
    expect(detail?.summary?.keyAsks.length).toBeGreaterThan(0);
    expect(detail?.commitments.length).toBeGreaterThan(0);

    const status = await service.getSyncStatus();
    expect(status.threadCount).toBe(1);
    expect(status.needsReplyCount).toBe(1);
    expect(status.commitmentCount).toBeGreaterThan(0);
  });

  it("re-summarizes a thread whose stored summary no key can decrypt", async () => {
    await service.summarizeThread("gmail-thread:alpha");
    // As if written under another Keychain identity: still encrypted, but unreadable here.
    const unreadable = `mbox:os:${Buffer.from("other identity").toString("base64")}`;
    db.prepare("UPDATE mailbox_summaries SET summary_text = ? WHERE thread_id = ?").run(
      unreadable,
      "gmail-thread:alpha",
    );

    const detail = await service.getThread("gmail-thread:alpha");
    expect(detail?.summary?.summary).toContain("Can you send the revised launch plan");
    const row = db
      .prepare("SELECT summary_text FROM mailbox_summaries WHERE thread_id = ?")
      .get("gmail-thread:alpha") as { summary_text: string };
    expect(row.summary_text).not.toBe(unreadable);
    expect(row.summary_text.startsWith("mbox:")).toBe(true);
  });

  it("lists OS-encrypted values and replaces one only while it is unchanged", async () => {
    await service.summarizeThread("gmail-thread:alpha");
    const legacy = `mbox:os:${Buffer.from("legacy").toString("base64")}`;
    db.prepare("UPDATE mailbox_summaries SET summary_text = ? WHERE thread_id = ?").run(
      legacy,
      "gmail-thread:alpha",
    );

    expect(await service.listOsEncryptedValues("summaries.summary_text")).toEqual([
      { key: "gmail-thread:alpha", value: legacy },
    ]);
    expect(
      await service.replaceEncryptedValueIfUnchanged(
        "summaries.summary_text",
        "gmail-thread:alpha",
        "mbox:os:bmV3",
        "mbox:os:c3RhbGU=",
      ),
    ).toBe(false);
    expect(
      await service.replaceEncryptedValueIfUnchanged(
        "summaries.summary_text",
        "gmail-thread:alpha",
        "mbox:os:bmV3",
        legacy,
      ),
    ).toBe(true);
    expect(await service.listOsEncryptedValues("summaries.summary_text")).toEqual([
      { key: "gmail-thread:alpha", value: "mbox:os:bmV3" },
    ]);
  });

  it("stores schedule suggestions in a thread proposal preview", async () => {
    const scheduled = await service.scheduleReply("gmail-thread:alpha");
    expect(scheduled.threadId).toBe("gmail-thread:alpha");
    expect(scheduled.suggestions.length).toBeGreaterThan(0);

    const detail = await service.getThread("gmail-thread:alpha");
    const scheduleProposal = detail?.proposals.find(
      (proposal) => proposal.type === "schedule" && proposal.status === "suggested",
    );

    expect(scheduleProposal).toBeTruthy();
    expect(scheduleProposal?.preview).toMatchObject({
      suggestions: scheduled.suggestions,
    });
    expect(Array.isArray(scheduleProposal?.preview?.slotOptions)).toBe(true);
  });

  it("allows generated drafts to be discarded", async () => {
    const draft = await service.generateDraft("gmail-thread:alpha");
    expect(draft).toBeTruthy();

    const storedDraft = db
      .prepare("SELECT body_text FROM mailbox_drafts WHERE id = ?")
      .get(draft?.id) as { body_text: string };
    expect(storedDraft.body_text.startsWith("mbox:")).toBe(true);

    await service.applyAction({
      threadId: "gmail-thread:alpha",
      draftId: draft?.id,
      type: "discard_draft",
    });

    const detail = await service.getThread("gmail-thread:alpha");
    expect(detail?.drafts.map((entry) => entry.id)).not.toContain(draft?.id);
    expect(
      detail?.proposals.some(
        (proposal) => proposal.type === "reply" && proposal.status === "suggested",
      ),
    ).toBe(false);
  });

  describe("creating a calendar event that a person approved", () => {
    const threadId = "gmail-thread:alpha";
    let calendarSpy: ReturnType<typeof vi.spyOn>;
    let settingsSpy: ReturnType<typeof vi.spyOn>;
    let busy: Array<{ start: { dateTime: string } }>;

    beforeEach(async () => {
      busy = [];
      calendarSpy = vi
        .spyOn(await import("../../utils/google-calendar-api"), "googleCalendarRequest")
        .mockImplementation((async () => ({ data: { items: busy } })) as never);
      const { GoogleWorkspaceSettingsManager } =
        await import("../../settings/google-workspace-manager");
      settingsSpy = vi
        .spyOn(GoogleWorkspaceSettingsManager, "loadSettings")
        .mockReturnValue({ enabled: true } as never);
    });
    afterEach(() => {
      calendarSpy.mockRestore();
      settingsSpy.mockRestore();
    });

    const createdEvents = () =>
      calendarSpy.mock.calls
        .map(([, request]: Any[]) => request)
        .filter((request: Any) => request.method === "POST");
    const proposal = async () => {
      await service.scheduleReply(threadId);
      const detail = await service.getThread(threadId);
      return detail!.proposals.find((entry) => entry.type === "schedule")!;
    };

    it("creates the event that was previewed, without changing anything before", async () => {
      const { id: proposalId, preview } = await proposal();
      const [slot] = preview!.slotOptions as Array<{ label: string; start: string; end: string }>;
      const scheduled = await service.previewScheduleEvent({ proposalId });
      expect(scheduled).toEqual({
        threadId,
        calendarId: "primary",
        event: {
          summary: "Q2 launch review",
          description: `Scheduled from Inbox Agent. Suggested slot: ${slot.label}`,
          start: { dateTime: slot.start },
          end: { dateTime: slot.end },
          attendees: [{ email: "alex@acme.com" }],
        },
      });
      expect(createdEvents()).toEqual([]);

      await service.applyAction({ threadId, proposalId, type: "schedule_event" }, scheduled);
      expect(createdEvents()).toEqual([
        { method: "POST", path: "/calendars/primary/events", body: scheduled.event },
      ]);
    });

    it.each([
      ["title", "UPDATE mailbox_threads SET subject = 'Other subject'"],
      ["guest", `UPDATE mailbox_threads SET participants_json = '[{"email":"other@example.com"}]'`],
      [
        "proposed time",
        `UPDATE mailbox_action_proposals SET preview_json =
          '{"slotOptions":[{"label":"Later","start":"2030-01-07T10:00:00.000Z","end":"2030-01-07T10:30:00.000Z"}]}'`,
      ],
    ])("creates nothing when the %s changed after approval", async (_name, change) => {
      const { id: proposalId } = await proposal();
      const scheduled = await service.previewScheduleEvent({ proposalId });
      db.exec(change);

      await expect(
        service.applyAction({ threadId, proposalId, type: "schedule_event" }, scheduled),
      ).rejects.toThrow("changed after approval");
      expect(createdEvents()).toEqual([]);
    });

    it("creates nothing when the slot was taken while the person decided", async () => {
      const scheduled = await service.previewScheduleEvent({ threadId });
      busy = [{ start: scheduled.event.start }];

      await expect(
        service.applyAction({ threadId, type: "schedule_event" }, scheduled),
      ).rejects.toThrow("changed after approval");
      expect(createdEvents()).toEqual([]);
    });

    it("still creates an event from the inbox screen, which has no approval step", async () => {
      await service.applyAction({ threadId, type: "schedule_event" });
      expect(createdEvents()).toHaveLength(1);
    });
  });

  describe("previewing an inbox change for approval", () => {
    const threadId = "gmail-thread:alpha";

    it("finds the thread through a proposal", async () => {
      await service.scheduleReply(threadId);
      const [{ id: proposalId }] = (await service.getThread(threadId))!.proposals;
      expect(await service.previewInboxChange({ type: "trash", proposalId })).toEqual({
        threadId,
        subject: "Q2 launch review",
      });
    });

    it("names a label by its name in the thread's own account", async () => {
      const { account_id: accountId } = db
        .prepare("SELECT account_id FROM mailbox_threads WHERE id = ?")
        .get(threadId) as { account_id: string };
      const other = "gmail:other@example.com";
      db.prepare(
        `INSERT INTO mailbox_accounts (id, provider, address, display_name, status, capabilities_json, created_at, updated_at)
         VALUES (?, 'gmail', 'other@example.com', 'Other', 'connected', '[]', ?, ?)`,
      ).run(other, now, now);
      const insert = db.prepare(
        `INSERT INTO mailbox_labels (id, account_id, provider_label_id, name, created_at, updated_at)
         VALUES (?, ?, 'Label_7', ?, ?, ?)`,
      );
      insert.run("other-label", other, "A label elsewhere", now, now);
      insert.run("label", accountId, "Later", now, now);

      const preview = (label?: string) =>
        service.previewInboxChange({ type: "label", threadId, label });
      expect(await preview("Label_7")).toMatchObject({ threadId, labelName: "Later" });
      expect(await preview("Unknown")).toMatchObject({ threadId, labelName: "Unknown" });
      await expect(preview()).rejects.toThrow("Missing label");
    });

    it("names labels that are stored as folders, by their latest name", async () => {
      const { account_id: accountId } = db
        .prepare("SELECT account_id FROM mailbox_threads WHERE id = ?")
        .get(threadId) as { account_id: string };
      db.prepare(
        `INSERT INTO mailbox_folders (id, account_id, provider_folder_id, name, role, created_at, updated_at)
         VALUES ('folder', ?, 'Label_8', 'Presentations', 'sent', ?, ?)`,
      ).run(accountId, now, now);
      db.prepare(
        `INSERT INTO mailbox_labels (id, account_id, provider_label_id, name, created_at, updated_at)
         VALUES ('label', ?, 'Label_8', 'Old name', ?, ?)`,
      ).run(accountId, now - 1_000, now - 1_000);

      expect(
        await service.previewInboxChange({ type: "label", threadId, label: "Label_8" }),
      ).toEqual({ threadId, subject: "Q2 launch review", labelName: "Presentations" });
    });

    it.each([
      ["TRASH", "trash"],
      ["SPAM", "spam"],
    ])("says that Gmail moves a thread labelled %s", async (label, movesTo) => {
      expect(await service.previewInboxChange({ type: "label", threadId, label })).toMatchObject({
        movesTo,
      });
      db.exec("UPDATE mailbox_threads SET provider = 'agentmail'");
      expect(
        await service.previewInboxChange({ type: "label", threadId, label }),
      ).not.toHaveProperty("movesTo");
    });

    it("names the draft that is discarded, also when a newer one follows", async () => {
      const insertDraft = (id: string, updatedAt: number) =>
        db
          .prepare(
            `INSERT INTO mailbox_drafts
              (id, thread_id, subject, body_text, tone, rationale, schedule_notes, metadata_json, created_at, updated_at)
             VALUES (?, ?, ?, 'Text', 'concise', 'Test', NULL, '{}', ?, ?)`,
          )
          .run(id, threadId, `Subject of ${id}`, updatedAt, updatedAt);
      insertDraft("draft-1", now);
      const change = await service.previewInboxChange({ type: "discard_draft", threadId });
      expect(change).toEqual({ threadId, draftId: "draft-1", subject: "Subject of draft-1" });

      insertDraft("draft-2", now + 1_000);
      await service.applyAction({ type: "discard_draft", ...change });
      expect(db.prepare("SELECT id FROM mailbox_drafts").all()).toEqual([{ id: "draft-2" }]);
    });
  });

  describe("sending a draft that a person approved", () => {
    const threadId = "gmail-thread:alpha";
    let gmailRequestSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      gmailRequestSpy = vi
        .spyOn(await import("../../utils/gmail-api"), "gmailRequest")
        .mockResolvedValue({ data: {} } as never);
    });
    afterEach(() => gmailRequestSpy.mockRestore());

    function insertDraft(id: string, body: string, updatedAt: number) {
      db.prepare(
        `INSERT INTO mailbox_drafts
          (id, thread_id, subject, body_text, tone, rationale, schedule_notes, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'concise', 'Test', NULL, '{}', ?, ?)`,
      ).run(id, threadId, `Subject of ${id}`, body, updatedAt, updatedAt);
    }
    const sentMessages = () =>
      gmailRequestSpy.mock.calls.map(([, request]: Any[]) =>
        Buffer.from(request.body.raw, "base64url").toString(),
      );

    it("sends the email that was previewed", async () => {
      insertDraft("draft-1", "Approved text", now);
      const email = await service.previewDraftSend({ threadId });
      expect(email).toEqual({
        threadId,
        draftId: "draft-1",
        provider: "gmail",
        to: ["alex@acme.com"],
        subject: "Subject of draft-1",
        body: "Approved text",
      });

      await service.applyAction({ threadId, type: "send_draft", draftId: email.draftId }, email);
      expect(sentMessages()).toEqual([
        expect.stringMatching(
          /^To: alex@acme\.com\r\nSubject: Subject of draft-1\r\n[^]*\r\n\r\nApproved text$/,
        ),
      ]);
    });

    it.each([
      ["text", "UPDATE mailbox_drafts SET body_text = 'Other text'"],
      ["subject", "UPDATE mailbox_drafts SET subject = 'Other subject'"],
      [
        "recipient",
        `UPDATE mailbox_threads SET participants_json = '[{"email":"other@example.com"}]'`,
      ],
    ])("sends nothing when the %s changed after approval", async (_name, change) => {
      insertDraft("draft-1", "Approved text", now);
      const email = await service.previewDraftSend({ threadId });
      db.exec(change);

      await expect(
        service.applyAction({ threadId, type: "send_draft", draftId: email.draftId }, email),
      ).rejects.toThrow("changed after approval");
      expect(gmailRequestSpy).not.toHaveBeenCalled();
    });

    it("sends the approved draft when the thread has a newer one", async () => {
      insertDraft("draft-1", "Approved text", now);
      const email = await service.previewDraftSend({ threadId });
      insertDraft("draft-2", "Newer text", now + 1_000);

      await service.applyAction({ threadId, type: "send_draft", draftId: email.draftId }, email);
      expect(sentMessages()).toEqual([expect.stringContaining("Approved text")]);
    });

    it("still sends an edited draft for the inbox screen, which has no approval step", async () => {
      insertDraft("draft-1", "Stored text", now);
      await service.applyAction({
        threadId,
        type: "send_draft",
        draftId: "draft-1",
        draftBody: "Edited text",
      });
      expect(sentMessages()).toEqual([expect.stringContaining("Edited text")]);
    });

    it("ties an AgentMail reply to the message whose recipients were shown", async () => {
      insertDraft("draft-1", "Approved text", now);
      db.exec(
        `INSERT INTO mailbox_accounts
          (id, provider, address, status, capabilities_json, created_at, updated_at)
         VALUES ('agentmail:pod-1:inbox-1', 'agentmail', 'test@example.com', 'connected', '[]', 1, 1);
         UPDATE mailbox_threads SET provider = 'agentmail', account_id = 'agentmail:pod-1:inbox-1'`,
      );
      db.prepare("UPDATE mailbox_messages SET cc_json = ?").run(
        JSON.stringify([{ email: "copy@example.com" }]),
      );
      const replyAllMessage = vi.fn().mockResolvedValue({});
      const clientSpy = vi
        .spyOn(service as Any, "getAgentMailClient")
        .mockReturnValue({ replyAllMessage } as never);
      try {
        const email = await service.previewDraftSend({ threadId });
        expect(email.to).toEqual(["alex@acme.com", "test@example.com", "copy@example.com"]);
        const send = () =>
          service.applyAction({ threadId, type: "send_draft", draftId: email.draftId }, email);

        db.exec("UPDATE mailbox_messages SET direction = 'incoming'");
        await expect(send()).rejects.toThrow("changed after approval");
        expect(replyAllMessage).not.toHaveBeenCalled();

        db.exec("UPDATE mailbox_messages SET direction = 'outgoing' WHERE from_name = 'Test User'");
        await send();
        expect(replyAllMessage).toHaveBeenCalledWith("inbox-1", "m-1", {
          text: "Approved text",
          subject: "Subject of draft-1",
        });
      } finally {
        clientSpy.mockRestore();
      }
    });
  });

  it("queues compose sends, preserves the undo window, and drains Gmail sends with attachments", async () => {
    const gmailApi = await import("../../utils/gmail-api");
    const gmailRequestSpy = vi
      .spyOn(gmailApi, "gmailRequest")
      .mockImplementation(async (_settings, request) => {
        if (request.path === "/users/me/drafts") {
          return { data: { id: "provider-draft-1" } } as never;
        }
        if (request.path === "/users/me/drafts/send") {
          return { data: { id: "provider-message-1" } } as never;
        }
        return { data: {} } as never;
      });
    const attachmentPath = path.join(tmpDir, "launch-plan.txt");
    fs.writeFileSync(attachmentPath, "Launch plan attachment");
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      "workspace-mailbox-attachments",
      "Mailbox Attachments",
      tmpDir,
      now,
      Date.now() + 1_000_000,
      JSON.stringify({ read: true, write: true, delete: false, network: true, shell: false }),
    );

    try {
      await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
      const draft = await service.createMailboxDraft({
        threadId: "gmail-thread:alpha",
        mode: "reply",
        bodyText: "Here is the revised launch plan.",
      });
      const draftWithAttachment = await service.addMailboxDraftAttachment(draft.id, {
        path: attachmentPath,
      });
      expect(draftWithAttachment.attachments[0]?.filename).toBe("launch-plan.txt");

      const outgoing = await service.sendMailboxDraft(draft.id);
      const queuedAction = db
        .prepare(
          "SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'",
        )
        .get(draft.id) as { id: string };
      expect(outgoing.status).toBe("queued");

      db.prepare("UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE id = ?").run(
        Date.now() - 1000,
        queuedAction.id,
      );
      const result = await service.processMailboxQueue();
      expect(result.succeeded).toBe(1);

      const sentDraft = db
        .prepare("SELECT status, provider_draft_id FROM mailbox_compose_drafts WHERE id = ?")
        .get(draft.id) as { status: string; provider_draft_id: string | null };
      expect(sentDraft).toEqual({ status: "sent", provider_draft_id: "provider-draft-1" });

      const sentOutgoing = db
        .prepare("SELECT status, provider_message_id FROM mailbox_outgoing_messages WHERE id = ?")
        .get(outgoing.id) as { status: string; provider_message_id: string | null };
      expect(sentOutgoing).toEqual({ status: "sent", provider_message_id: "provider-message-1" });

      const createDraftCall = gmailRequestSpy.mock.calls.find(
        ([, request]) => request.path === "/users/me/drafts",
      );
      const raw = (createDraftCall?.[1].body as Any)?.message?.raw as string;
      const decoded = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
        "utf8",
      );
      expect(decoded).toContain("launch-plan.txt");
      expect(decoded).toContain(Buffer.from("Launch plan attachment").toString("base64"));
    } finally {
      gmailRequestSpy.mockRestore();
    }
  });

  it("rejects compose attachments outside the draft workspace, including symlinks", async () => {
    const draftWorkspace = path.join(tmpDir, "draft-workspace");
    const otherWorkspace = path.join(tmpDir, "other-workspace");
    fs.mkdirSync(draftWorkspace);
    fs.mkdirSync(otherWorkspace);
    const allowedAttachment = path.join(draftWorkspace, "allowed.txt");
    const otherAttachment = path.join(otherWorkspace, "secret.txt");
    const symlinkAttachment = path.join(draftWorkspace, "linked-secret.txt");
    fs.writeFileSync(allowedAttachment, "ok");
    fs.writeFileSync(otherAttachment, "secret");
    fs.symlinkSync(otherAttachment, symlinkAttachment);

    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      "workspace-draft-attachments",
      "Draft Attachments",
      draftWorkspace,
      now,
      Date.now() + 1_000_000,
      JSON.stringify({ read: true, write: true, delete: false, network: true, shell: false }),
    );
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      "workspace-other-attachments",
      "Other Attachments",
      otherWorkspace,
      now,
      now,
      JSON.stringify({ read: true, write: true, delete: false, network: true, shell: false }),
    );

    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Attachment boundary test.",
    });

    await expect(
      service.addMailboxDraftAttachment(draft.id, { path: otherAttachment }),
    ).rejects.toThrow(/outside the draft workspace/i);
    await expect(
      service.addMailboxDraftAttachment(draft.id, { path: symlinkAttachment }),
    ).rejects.toThrow(/outside the draft workspace/i);

    const updated = await service.addMailboxDraftAttachment(draft.id, {
      path: allowedAttachment,
    });
    expect(updated.attachments[0]?.filename).toBe("allowed.txt");
  });

  it("undoes a queued compose send by returning the draft to editing", async () => {
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Hold this send.",
    });
    await service.sendMailboxDraft(draft.id);
    const queuedAction = db
      .prepare("SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'")
      .get(draft.id) as { id: string };

    await service.undoMailboxAction(queuedAction.id);

    const restored = await service.getMailboxDraft(draft.id);
    expect(restored).toMatchObject({ status: "local", bodyText: "Hold this send." });
    const cancelledOutgoing = db
      .prepare("SELECT status FROM mailbox_outgoing_messages WHERE draft_id = ?")
      .get(draft.id) as { status: string };
    const cancelledAction = db
      .prepare("SELECT status FROM mailbox_queued_actions WHERE id = ?")
      .get(queuedAction.id) as { status: string };
    expect(cancelledOutgoing.status).toBe("cancelled");
    expect(cancelledAction.status).toBe("cancelled");
    await expect(service.undoMailboxAction(queuedAction.id)).rejects.toThrow("already undone");
  });

  it("refuses to undo a send the outbox already picked up, and keeps a failed send's draft", async () => {
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Already going.",
    });
    await service.sendMailboxDraft(draft.id);
    const { id } = db
      .prepare("SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'")
      .get(draft.id) as { id: string };

    db.prepare("UPDATE mailbox_queued_actions SET status = 'running' WHERE id = ?").run(id);
    await expect(service.undoMailboxAction(id)).rejects.toThrow("already on its way");
    expect((await service.getMailboxDraft(draft.id))?.status).toBe("queued");

    db.prepare("UPDATE mailbox_queued_actions SET status = 'failed' WHERE id = ?").run(id);
    db.prepare("UPDATE mailbox_compose_drafts SET status = 'failed' WHERE id = ?").run(draft.id);
    await service.undoMailboxAction(id);
    expect((await service.getMailboxDraft(draft.id))?.status).toBe("failed");
    expect(db.prepare("SELECT status FROM mailbox_queued_actions WHERE id = ?").get(id)).toEqual({
      status: "cancelled",
    });
  });

  it("takes back a queued send and returns the draft to editing", async () => {
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Hold this one too.",
    });
    await service.sendMailboxDraft(draft.id);

    expect(await service.cancelMailboxDraftSend(draft.id)).toBe(true);
    const restored = await service.getMailboxDraft(draft.id);
    expect(restored).toMatchObject({ status: "local", bodyText: "Hold this one too." });
    expect(restored?.sendAfter).toBeUndefined();
    const statuses = db
      .prepare(
        `SELECT (SELECT status FROM mailbox_outgoing_messages WHERE draft_id = ?) AS outgoing,
                (SELECT status FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send') AS action`,
      )
      .get(draft.id, draft.id);
    expect(statuses).toEqual({ outgoing: "cancelled", action: "cancelled" });
    // Nothing left to take back.
    expect(await service.cancelMailboxDraftSend(draft.id)).toBe(false);
  });

  it("won't take back a send that is due or already picked up", async () => {
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Too late to undo.",
    });
    await service.sendMailboxDraft(draft.id);
    // Due in under a second.
    db.prepare(
      "UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE draft_id = ? AND action_type = 'send'",
    ).run(Date.now() + 500, draft.id);
    expect(await service.cancelMailboxDraftSend(draft.id)).toBe(false);
    // Picked up by the outbox.
    db.prepare(
      "UPDATE mailbox_queued_actions SET status = 'running', next_attempt_at = ? WHERE draft_id = ?",
    ).run(Date.now() + 3_600_000, draft.id);
    expect(await service.cancelMailboxDraftSend(draft.id)).toBe(false);
    expect((await service.getMailboxDraft(draft.id))?.status).toBe("queued");
  });

  it("refuses a second send while one is queued, and never sends a sent draft again", async () => {
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft(
      { threadId: "gmail-thread:alpha", mode: "reply", bodyText: "Just once." },
      { source: "today_reply_draft" },
    );
    expect(
      JSON.parse(
        (
          db
            .prepare("SELECT metadata_json FROM mailbox_compose_drafts WHERE id = ?")
            .get(draft.id) as { metadata_json: string }
        ).metadata_json,
      ),
    ).toMatchObject({ source: "today_reply_draft" });
    await service.sendMailboxDraft(draft.id);
    expect(await service.hasActiveDraftSend(draft.id)).toBe(true);
    await expect(service.sendMailboxDraft(draft.id)).rejects.toThrow("already being sent");

    const { id } = db
      .prepare("SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'")
      .get(draft.id) as { id: string };
    db.prepare("UPDATE mailbox_compose_drafts SET status = 'sent' WHERE id = ?").run(draft.id);
    const send = vi.spyOn(service as Any, "sendComposeDraftThroughProvider");
    await (service as Any).processMailboxQueuedAction(
      await (service as Any).getMailboxQueuedAction(id),
    );
    expect(send).not.toHaveBeenCalled();
    expect(db.prepare("SELECT status FROM mailbox_queued_actions WHERE id = ?").get(id)).toEqual({
      status: "cancelled",
    });
  });

  it("doesn't run a queued send that was cancelled after the outbox read it", async () => {
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Read, then cancelled.",
    });
    await service.sendMailboxDraft(draft.id);
    const { id } = db
      .prepare("SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'")
      .get(draft.id) as { id: string };
    const action = await (service as Any).getMailboxQueuedAction(id);
    expect(await service.cancelMailboxDraftSend(draft.id)).toBe(true);
    const send = vi.spyOn(service as Any, "executeQueuedDraftSend");
    await (service as Any).processMailboxQueuedAction(action);
    expect(send).not.toHaveBeenCalled();
    expect((await service.getMailboxDraft(draft.id))?.status).toBe("local");
  });

  it("persists client settings and retries failed queued sends", async () => {
    const settings = await service.updateMailboxClientSettings({
      remoteContentPolicy: "block",
      sendDelaySeconds: 0,
      syncRecentDays: 14,
      attachmentCache: "never_cache",
      notifications: "priority",
    });
    expect(settings).toMatchObject({
      remoteContentPolicy: "block",
      sendDelaySeconds: 0,
      syncRecentDays: 14,
      attachmentCache: "never_cache",
      notifications: "priority",
    });

    const gmailApi = await import("../../utils/gmail-api");
    const gmailRequestSpy = vi
      .spyOn(gmailApi, "gmailRequest")
      .mockRejectedValueOnce(new Error("temporary provider failure") as never)
      .mockResolvedValueOnce({ data: { id: "provider-draft-retry" } } as never)
      .mockResolvedValueOnce({ data: { id: "provider-message-retry" } } as never);

    try {
      await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
      const draft = await service.createMailboxDraft({
        threadId: "gmail-thread:alpha",
        mode: "reply",
        bodyText: "Retry me.",
      });
      await service.sendMailboxDraft(draft.id);
      const queuedAction = db
        .prepare(
          "SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'",
        )
        .get(draft.id) as { id: string };
      db.prepare("UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE id = ?").run(
        Date.now() - 1000,
        queuedAction.id,
      );

      const failed = await service.processMailboxQueue();
      expect(failed.failed).toBe(1);
      const failedRow = db
        .prepare("SELECT status, latest_error FROM mailbox_queued_actions WHERE id = ?")
        .get(queuedAction.id) as { status: string; latest_error: string | null };
      expect(failedRow.status).toBe("queued");
      expect(failedRow.latest_error).toContain("temporary provider failure");

      db.prepare("UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE id = ?").run(
        Date.now() - 1000,
        queuedAction.id,
      );
      const retried = await service.processMailboxQueue();
      expect(retried.succeeded).toBe(1);
      const sentOutgoing = db
        .prepare(
          "SELECT status, provider_message_id FROM mailbox_outgoing_messages WHERE draft_id = ?",
        )
        .get(draft.id) as { status: string; provider_message_id: string | null };
      expect(sentOutgoing.status).toBe("sent");
      expect(sentOutgoing.provider_message_id).toBe("provider-message-retry");
    } finally {
      gmailRequestSpy.mockRestore();
    }
  });

  it("fences compose sends when Gmail accepts a request but the response is lost", async () => {
    const gmailApi = await import("../../utils/gmail-api");
    const gmailRequestSpy = vi
      .spyOn(gmailApi, "gmailRequest")
      .mockImplementation(async (_settings, request) => {
        if (request.path === "/users/me/drafts") {
          return { data: { id: "provider-draft-ambiguous" } } as never;
        }
        if (request.path === "/users/me/drafts/send") {
          throw new Error("connection closed after provider accepted the request");
        }
        return { data: {} } as never;
      });

    try {
      await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
      const draft = await service.createMailboxDraft({
        threadId: "gmail-thread:alpha",
        mode: "reply",
        bodyText: "Do not duplicate this reply.",
      });
      const outgoing = await service.sendMailboxDraft(draft.id);
      const action = db
        .prepare(
          "SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'",
        )
        .get(draft.id) as { id: string };
      db.prepare("UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE id = ?").run(
        Date.now() - 1000,
        action.id,
      );

      const attempted = await service.processMailboxQueue();
      expect(attempted.failed).toBe(1);
      const actionRow = db
        .prepare("SELECT status, latest_error FROM mailbox_queued_actions WHERE id = ?")
        .get(action.id) as { status: string; latest_error: string };
      const draftRow = db
        .prepare("SELECT status, provider_draft_id FROM mailbox_compose_drafts WHERE id = ?")
        .get(draft.id) as { status: string; provider_draft_id: string | null };
      const outgoingRow = db
        .prepare("SELECT status FROM mailbox_outgoing_messages WHERE id = ?")
        .get(outgoing.id) as { status: string };

      expect(actionRow.status).toBe("outcome_unknown");
      expect(actionRow.latest_error).toContain("Check the provider's Sent folder");
      expect(draftRow).toEqual({
        status: "outcome_unknown",
        provider_draft_id: "provider-draft-ambiguous",
      });
      expect(outgoingRow.status).toBe("outcome_unknown");
      expect(
        gmailRequestSpy.mock.calls.filter(
          ([, request]) => request.path === "/users/me/drafts/send",
        ),
      ).toHaveLength(1);

      await expect(service.retryMailboxAction(action.id)).rejects.toThrow(
        /delivery status is unknown/i,
      );
      await service.processMailboxQueue();
      expect(
        gmailRequestSpy.mock.calls.filter(
          ([, request]) => request.path === "/users/me/drafts/send",
        ),
      ).toHaveLength(1);

      const reconciled = await service.resolveMailboxSendOutcome(action.id, "confirmed_sent");
      expect(reconciled.status).toBe("succeeded");
      expect(
        (
          db.prepare("SELECT status FROM mailbox_compose_drafts WHERE id = ?").get(draft.id) as {
            status: string;
          }
        ).status,
      ).toBe("sent");
      expect(
        (
          db
            .prepare("SELECT status FROM mailbox_outgoing_messages WHERE id = ?")
            .get(outgoing.id) as { status: string }
        ).status,
      ).toBe("sent");
      expect(
        gmailRequestSpy.mock.calls.filter(
          ([, request]) => request.path === "/users/me/drafts/send",
        ),
      ).toHaveLength(1);
    } finally {
      gmailRequestSpy.mockRestore();
    }
  });

  it("retries an ambiguous send only after the user confirms it was not delivered", async () => {
    const gmailApi = await import("../../utils/gmail-api");
    let sendAttempts = 0;
    const gmailRequestSpy = vi
      .spyOn(gmailApi, "gmailRequest")
      .mockImplementation(async (_settings, request) => {
        if (request.path === "/users/me/drafts") {
          return { data: { id: "provider-draft-manual-retry" } } as never;
        }
        if (request.path === "/users/me/drafts/send") {
          sendAttempts += 1;
          if (sendAttempts === 1) throw new Error("provider response lost");
          return { data: { id: "provider-message-manual-retry" } } as never;
        }
        return { data: {} } as never;
      });

    try {
      await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
      const draft = await service.createMailboxDraft({
        threadId: "gmail-thread:alpha",
        mode: "reply",
        bodyText: "Retry only after checking Sent.",
      });
      await service.sendMailboxDraft(draft.id);
      const action = db
        .prepare(
          "SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'",
        )
        .get(draft.id) as { id: string };
      db.prepare("UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE id = ?").run(
        Date.now() - 1000,
        action.id,
      );
      await service.processMailboxQueue();
      expect(
        (
          db.prepare("SELECT status FROM mailbox_queued_actions WHERE id = ?").get(action.id) as {
            status: string;
          }
        ).status,
      ).toBe("outcome_unknown");

      const retried = await service.resolveMailboxSendOutcome(action.id, "confirmed_not_sent");
      expect(retried.status).toBe("succeeded");
      expect(sendAttempts).toBe(2);
      expect(
        gmailRequestSpy.mock.calls.filter(([, request]) => request.path === "/users/me/drafts"),
      ).toHaveLength(1);
      expect(
        (
          db.prepare("SELECT status FROM mailbox_compose_drafts WHERE id = ?").get(draft.id) as {
            status: string;
          }
        ).status,
      ).toBe("sent");
    } finally {
      gmailRequestSpy.mockRestore();
    }
  });

  it("marks a compose send interrupted by restart as outcome unknown without replaying it", async () => {
    const gmailApi = await import("../../utils/gmail-api");
    const gmailRequestSpy = vi.spyOn(gmailApi, "gmailRequest");
    await service.updateMailboxClientSettings({ sendDelaySeconds: 3600 });
    const draft = await service.createMailboxDraft({
      threadId: "gmail-thread:alpha",
      mode: "reply",
      bodyText: "Recover without replay.",
    });
    const outgoing = await service.sendMailboxDraft(draft.id);
    const action = db
      .prepare("SELECT id FROM mailbox_queued_actions WHERE draft_id = ? AND action_type = 'send'")
      .get(draft.id) as { id: string };
    db.prepare("UPDATE mailbox_queued_actions SET status = 'running' WHERE id = ?").run(action.id);
    db.prepare("UPDATE mailbox_compose_drafts SET status = 'sending' WHERE id = ?").run(draft.id);
    db.prepare("UPDATE mailbox_outgoing_messages SET status = 'sending' WHERE id = ?").run(
      outgoing.id,
    );

    try {
      const result = await service.processMailboxQueue();
      expect(result.processed).toBe(0);
      expect(gmailRequestSpy).not.toHaveBeenCalled();
      expect(
        (
          db.prepare("SELECT status FROM mailbox_queued_actions WHERE id = ?").get(action.id) as {
            status: string;
          }
        ).status,
      ).toBe("outcome_unknown");
      expect(
        (
          db.prepare("SELECT status FROM mailbox_compose_drafts WHERE id = ?").get(draft.id) as {
            status: string;
          }
        ).status,
      ).toBe("outcome_unknown");
      expect(
        (
          db
            .prepare("SELECT status FROM mailbox_outgoing_messages WHERE id = ?")
            .get(outgoing.id) as { status: string }
        ).status,
      ).toBe("outcome_unknown");
    } finally {
      gmailRequestSpy.mockRestore();
    }
  });

  it("applies cleanup locally without mutating the mail server and restores the thread when new activity arrives", async () => {
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:cleanup",
      "gmail:test@example.com",
      "cleanup",
      "gmail",
      "Welcome to your Google Cloud Free Trial",
      "Low-priority promotional onboarding email.",
      JSON.stringify([{ email: "noreply@google.com", name: "Google Cloud" }]),
      JSON.stringify(["CATEGORY_PROMOTIONS"]),
      "promotions",
      8,
      3,
      0,
      0,
      1,
      1,
      0,
      1,
      now - 60 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:cleanup",
      "m-cleanup-1",
      "incoming",
      "Google Cloud",
      "noreply@google.com",
      JSON.stringify([{ email: "test@example.com", name: "Test User" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Welcome to your Google Cloud Free Trial",
      "Free trial onboarding",
      "This is a low-priority onboarding email.",
      now - 60 * 60 * 1000,
      0,
      JSON.stringify({}),
      now,
      now,
    );

    const gmailApi = await import("../../utils/gmail-api");
    const gmailRequestSpy = vi
      .spyOn(gmailApi, "gmailRequest")
      .mockResolvedValue({ data: {} } as never);

    try {
      const cleanupQueue = await service.reviewBulkAction({ type: "cleanup", limit: 10 });
      const cleanupProposal = cleanupQueue.proposals.find(
        (proposal) => proposal.threadId === "gmail-thread:cleanup",
      );

      expect(cleanupProposal).toBeTruthy();

      await service.applyAction({
        proposalId: cleanupProposal?.id,
        threadId: "gmail-thread:cleanup",
        type: "cleanup_local",
      });

      expect(gmailRequestSpy).not.toHaveBeenCalled();

      const hiddenRow = db
        .prepare(
          "SELECT handled, cleanup_candidate, local_inbox_hidden FROM mailbox_threads WHERE id = ?",
        )
        .get("gmail-thread:cleanup") as {
        handled: number;
        cleanup_candidate: number;
        local_inbox_hidden: number;
      };

      expect(hiddenRow.handled).toBe(1);
      expect(hiddenRow.cleanup_candidate).toBe(0);
      expect(hiddenRow.local_inbox_hidden).toBe(1);

      const inboxAfterCleanup = await service.listThreads({ mailboxView: "inbox", limit: 20 });
      expect(inboxAfterCleanup.map((thread) => thread.id)).not.toContain("gmail-thread:cleanup");

      const cleanupQueueAfterApply = await service.reviewBulkAction({ type: "cleanup", limit: 10 });
      expect(cleanupQueueAfterApply.proposals.map((proposal) => proposal.threadId)).not.toContain(
        "gmail-thread:cleanup",
      );

      await (service as Any).upsertThread({
        id: "gmail-thread:cleanup",
        accountId: "gmail:test@example.com",
        provider: "gmail",
        providerThreadId: "cleanup",
        subject: "Re: Welcome to your Google Cloud Free Trial",
        snippet: "A new reply came in.",
        participants: [{ email: "support@google.com", name: "Google Cloud Support" }],
        labels: ["CATEGORY_UPDATES"],
        category: "updates",
        priorityScore: 24,
        urgencyScore: 18,
        needsReply: false,
        staleFollowup: false,
        cleanupCandidate: false,
        handled: false,
        unreadCount: 1,
        lastMessageAt: now + 5 * 60 * 1000,
        messages: [
          {
            id: "cleanup-new-message",
            providerMessageId: "cleanup-new-message",
            direction: "incoming",
            from: { email: "support@google.com", name: "Google Cloud Support" },
            to: [{ email: "test@example.com", name: "Test User" }],
            cc: [],
            bcc: [],
            subject: "Re: Welcome to your Google Cloud Free Trial",
            snippet: "A new reply came in.",
            body: "A new reply came in.",
            receivedAt: now + 5 * 60 * 1000,
            unread: true,
          },
        ],
      });

      const storedMessage = db
        .prepare(
          "SELECT body_text, body_html FROM mailbox_messages WHERE thread_id = ? ORDER BY received_at DESC LIMIT 1",
        )
        .get("gmail-thread:cleanup") as { body_text: string; body_html: string | null };
      expect(storedMessage.body_text.startsWith("mbox:")).toBe(true);

      const inboxAfterNewActivity = await service.listThreads({ mailboxView: "inbox", limit: 20 });
      expect(inboxAfterNewActivity.map((thread) => thread.id)).toContain("gmail-thread:cleanup");

      const restoredRow = db
        .prepare("SELECT local_inbox_hidden FROM mailbox_threads WHERE id = ?")
        .get("gmail-thread:cleanup") as { local_inbox_hidden: number };
      expect(restoredRow.local_inbox_hidden).toBe(0);
    } finally {
      gmailRequestSpy.mockRestore();
    }
  });

  it("blocks noreply drafts unless the manual override is confirmed", async () => {
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:noreply",
      "gmail:test@example.com",
      "noreply",
      "gmail",
      "Your Apple receipt",
      "This is an automated message. Do not reply.",
      JSON.stringify([{ email: "no-reply@apple.com", name: "Apple" }]),
      JSON.stringify(["CATEGORY_UPDATES"]),
      "updates",
      18,
      12,
      0,
      0,
      0,
      1,
      1,
      1,
      now - 30 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:noreply",
      "m-noreply-1",
      "incoming",
      "Apple",
      "no-reply@apple.com",
      JSON.stringify([{ email: "test@example.com", name: "Test User" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Your Apple receipt",
      "Automated receipt",
      "This is an automated message about your purchase. Do not reply to this email.",
      now - 30 * 60 * 1000,
      1,
      JSON.stringify({}),
      now,
      now,
    );

    const summary = await service.summarizeThread("gmail-thread:noreply");
    expect(summary?.suggestedNextAction).toBe("Keep as reference");

    await expect(service.generateDraft("gmail-thread:noreply")).rejects.toThrow(/no-reply sender/i);

    const draft = await service.generateDraft("gmail-thread:noreply", {
      tone: "concise",
      allowNoreplySender: true,
    });
    expect(draft).toBeTruthy();
    expect(draft?.subject).toBe("Re: Your Apple receipt");
  });

  it("searches sender and body content and computes contact intelligence", async () => {
    const senderMatches = await service.listThreads({ query: "alex@acme.com" });
    expect(senderMatches.map((thread) => thread.id)).toContain("gmail-thread:alpha");

    const bodyMatches = await service.listThreads({ query: "meeting times" });
    expect(bodyMatches.map((thread) => thread.id)).toContain("gmail-thread:alpha");

    const unreadMatches = await service.listThreads({ unreadOnly: true });
    expect(unreadMatches.map((thread) => thread.id)).toContain("gmail-thread:alpha");

    const detail = await service.getThread("gmail-thread:alpha");
    expect(detail?.contactMemory?.recentSubjects).toContain("Q2 launch review");
    expect(detail?.contactMemory?.styleSignals?.length).toBeGreaterThan(0);
    expect(detail?.research?.relationshipSummary).toContain("Average response time");
    expect(detail?.research?.nextSteps?.length).toBeGreaterThan(0);
  });

  it("finds work threads older than the first page of unrelated mail", async () => {
    db.prepare("UPDATE mailbox_threads SET domain_category = 'customer' WHERE id = ?").run(
      "gmail-thread:alpha",
    );
    const insert = db.prepare(`
      INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json,
         labels_json, category, domain_category, last_message_at, created_at, updated_at)
      SELECT ?, account_id, ?, provider, 'Newer newsletter', '', '[]', '[]',
             'other', 'newsletters', ?, created_at, updated_at
      FROM mailbox_threads WHERE id = 'gmail-thread:alpha'
    `);
    for (let index = 0; index < 40; index++) {
      insert.run(`newsletter:${index}`, `newsletter:${index}`, now + index + 1);
    }

    const firstPage = await service.listThreads({
      mailboxView: "all",
      sortBy: "recent",
      limit: 40,
    });
    expect(firstPage).toHaveLength(40);
    expect(firstPage.map((thread) => thread.id)).not.toContain("gmail-thread:alpha");

    const work = await service.listThreads({
      mailboxView: "all",
      sortBy: "recent",
      domainCategory: "work",
      limit: 40,
    });
    expect(work.map((thread) => thread.id)).toEqual(["gmail-thread:alpha"]);
  });

  it("filters Today/domain buckets and includes attachment metadata in mailbox search", async () => {
    db.prepare(
      `UPDATE mailbox_threads
       SET today_bucket = ?, domain_category = ?
       WHERE id = ?`,
    ).run("needs_action", "customer", "gmail-thread:alpha");

    db.prepare(
      `INSERT INTO mailbox_attachments
        (id, thread_id, message_id, provider, provider_message_id, provider_attachment_id, filename, mime_type, size, extraction_status, extraction_error, metadata_json, created_at, updated_at)
       VALUES (?, ?, (SELECT id FROM mailbox_messages WHERE thread_id = ? LIMIT 1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "att-alpha-contract",
      "gmail-thread:alpha",
      "gmail-thread:alpha",
      "gmail",
      "m-1",
      "gmail-att-1",
      "launch-contract.pdf",
      "application/pdf",
      1200,
      "not_indexed",
      null,
      JSON.stringify({}),
      now,
      now,
    );

    const todayMatches = await service.listThreads({ todayBucket: "needs_action" });
    expect(todayMatches.map((thread) => thread.id)).toContain("gmail-thread:alpha");
    expect(todayMatches[0]?.todayBucket).toBe("needs_action");
    expect(todayMatches[0]?.domainCategory).toBe("customer");
    expect(todayMatches[0]?.attachments?.[0]?.filename).toBe("launch-contract.pdf");

    const attachmentMatches = await service.listThreads({ attachmentQuery: "contract" });
    expect(attachmentMatches.map((thread) => thread.id)).toContain("gmail-thread:alpha");

    const fetchAttachmentBytesSpy = vi
      .spyOn(service as Any, "fetchMailboxAttachmentBytes")
      .mockResolvedValue(Buffer.from("ignored"));
    const extractAttachmentTextSpy = vi
      .spyOn(service as Any, "extractTextFromAttachmentBytes")
      .mockResolvedValue({
        text: "Executed renewal clause for the launch agreement.",
        mode: "plain-text",
      });

    await service.extractMailboxAttachmentText("att-alpha-contract");

    const attachmentTextMatches = await service.listThreads({ attachmentQuery: "renewal clause" });
    expect(attachmentTextMatches.map((thread) => thread.id)).toContain("gmail-thread:alpha");

    fetchAttachmentBytesSpy.mockRestore();
    extractAttachmentTextSpy.mockRestore();
  });

  it("builds sender cleanup and mailbox ask results from local evidence", async () => {
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, today_bucket, domain_category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:newsletter",
      "gmail:test@example.com",
      "newsletter",
      "gmail",
      "Weekly product digest",
      "A digest you can clean up.",
      JSON.stringify([{ email: "news@example.com", name: "News" }]),
      JSON.stringify([]),
      "updates",
      "more_to_browse",
      "newsletters",
      5,
      0,
      0,
      0,
      1,
      1,
      0,
      1,
      now - 2000,
      now,
      JSON.stringify({}),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:newsletter",
      "m-news",
      "incoming",
      "News",
      "news@example.com",
      JSON.stringify([{ email: "test@example.com", name: "Test User" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Weekly product digest",
      "A digest you can clean up.",
      "Weekly product updates and links.",
      now - 2000,
      0,
      JSON.stringify({}),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_search_records
         (record_type, record_id, thread_id, message_id, attachment_id, subject, sender, body, attachment_filename, attachment_text)
       VALUES ('message', ?, ?, ?, NULL, ?, ?, ?, '', '')`,
    ).run(
      "stale-newsletter-fts",
      "gmail-thread:newsletter",
      "m-news",
      "Launch plan digest",
      "news@example.com",
      "An unrelated launch plan mention already present in the FTS table.",
    );
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, today_bucket, domain_category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:qnb-statement",
      "gmail:test@example.com",
      "qnb-statement",
      "gmail",
      "QNB E-Ekstre",
      "Miles&Smiles QNB First kredi kartinizin hesap ozeti ektedir.",
      JSON.stringify([{ email: "qnb@example.com", name: "QNB E-Ekstre" }]),
      JSON.stringify([]),
      "updates",
      "needs_action",
      "finance",
      60,
      70,
      0,
      0,
      0,
      0,
      0,
      1,
      now - 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:qnb-statement",
      "m-qnb",
      "incoming",
      "QNB E-Ekstre",
      "qnb@example.com",
      JSON.stringify([{ email: "test@example.com", name: "Test User" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "QNB E-Ekstre",
      "Son Odeme Tarihi 11/05/2026",
      "QNB credit card account extract. Donem Borcu 36,243.09 TL. Asgari Odeme Tutari 14,498.00 TL. Son Odeme Tarihi 11/05/2026.",
      now - 1000,
      0,
      JSON.stringify({}),
      now,
      now,
    );

    const senderDigest = await service.getMailboxSenderCleanupDigest({ limit: 5 });
    expect(senderDigest.senders.some((sender) => sender.email === "news@example.com")).toBe(true);

    const ask = await service.askMailbox({ query: "launch plan", includeAnswer: false });
    expect(ask.results.map((result) => result.thread.id)).toContain("gmail-thread:alpha");
    expect(ask.usedLlm).toBe(false);

    const paymentAsk = await service.askMailbox({
      query: "when do I need to make a payment to QNB bank for my credit card",
      includeAnswer: false,
    });
    expect(paymentAsk.results[0]?.thread.id).toBe("gmail-thread:qnb-statement");
    expect(paymentAsk.results[0]?.searchSources).toEqual(expect.arrayContaining(["local_fts"]));
    expect(paymentAsk.results[0]?.evidenceSnippets?.join(" ")).toContain(
      "Son Odeme Tarihi 11/05/2026",
    );
  });

  it("creates prioritized follow-up drafts for sent threads without replies", async () => {
    const staleOutboundAt = now - 26 * 60 * 60 * 1000;
    const repliedOutboundAt = now - 30 * 60 * 60 * 1000;
    const existingDraftOutboundAt = now - 28 * 60 * 60 * 1000;

    for (const thread of [
      {
        id: "gmail-thread:sent-followup",
        providerThreadId: "sent-followup",
        subject: "Proposal review",
        snippet: "Following up on the proposal.",
        participants: [{ email: "jordan@example.com", name: "Jordan" }],
        priorityScore: 92,
        urgencyScore: 88,
        lastMessageAt: staleOutboundAt,
      },
      {
        id: "gmail-thread:sent-replied",
        providerThreadId: "sent-replied",
        subject: "Already replied",
        snippet: "This thread received a reply.",
        participants: [{ email: "casey@example.com", name: "Casey" }],
        priorityScore: 99,
        urgencyScore: 99,
        lastMessageAt: now - 60 * 60 * 1000,
      },
      {
        id: "gmail-thread:sent-existing-draft",
        providerThreadId: "sent-existing-draft",
        subject: "Existing draft",
        snippet: "This thread already has a draft.",
        participants: [{ email: "riley@example.com", name: "Riley" }],
        priorityScore: 89,
        urgencyScore: 80,
        lastMessageAt: existingDraftOutboundAt,
      },
    ]) {
      db.prepare(
        `INSERT INTO mailbox_threads
          (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        thread.id,
        "gmail:test@example.com",
        thread.providerThreadId,
        "gmail",
        thread.subject,
        thread.snippet,
        JSON.stringify(thread.participants),
        JSON.stringify([]),
        "follow_up",
        thread.priorityScore,
        thread.urgencyScore,
        0,
        0,
        0,
        0,
        0,
        1,
        thread.lastMessageAt,
        now,
        JSON.stringify({}),
        now,
        now,
      );
    }

    const insertMessage = (
      threadId: string,
      providerMessageId: string,
      direction: "incoming" | "outgoing",
      fromEmail: string,
      fromName: string,
      to: Array<{ email: string; name?: string }>,
      subject: string,
      receivedAt: number,
    ) => {
      db.prepare(
        `INSERT INTO mailbox_messages
          (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        threadId,
        providerMessageId,
        direction,
        fromName,
        fromEmail,
        JSON.stringify(to),
        JSON.stringify([]),
        JSON.stringify([]),
        subject,
        "Message snippet",
        "Could you take a look when you have a chance?",
        receivedAt,
        direction === "incoming" ? 1 : 0,
        JSON.stringify({}),
        now,
        now,
      );
    };

    insertMessage(
      "gmail-thread:sent-followup",
      "m-sent-followup",
      "outgoing",
      "test@example.com",
      "Test User",
      [{ email: "jordan@example.com", name: "Jordan" }],
      "Proposal review",
      staleOutboundAt,
    );
    insertMessage(
      "gmail-thread:sent-replied",
      "m-sent-replied-out",
      "outgoing",
      "test@example.com",
      "Test User",
      [{ email: "casey@example.com", name: "Casey" }],
      "Already replied",
      repliedOutboundAt,
    );
    insertMessage(
      "gmail-thread:sent-replied",
      "m-sent-replied-in",
      "incoming",
      "casey@example.com",
      "Casey",
      [{ email: "test@example.com", name: "Test User" }],
      "Re: Already replied",
      now - 60 * 60 * 1000,
    );
    insertMessage(
      "gmail-thread:sent-existing-draft",
      "m-sent-existing-draft",
      "outgoing",
      "test@example.com",
      "Test User",
      [{ email: "riley@example.com", name: "Riley" }],
      "Existing draft",
      existingDraftOutboundAt,
    );
    db.prepare(
      `INSERT INTO mailbox_drafts
        (id, thread_id, subject, body_text, tone, rationale, schedule_notes, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:sent-existing-draft",
      "Re: Existing draft",
      "Existing body",
      "concise",
      "Already drafted",
      JSON.stringify({}),
      now,
      now,
    );

    const ask = await service.askMailbox({
      query:
        "Please nudge anyone I have not heard back from after 24 hours and write polite follow-up drafts for the most important ones.",
      includeAnswer: true,
    });

    expect(ask.action?.type).toBe("sent_followup_drafts");
    expect(ask.action?.result.createdDraftCount).toBe(1);
    expect(ask.action?.result.skippedExistingDraftCount).toBe(1);
    expect(ask.results.map((result) => result.thread.id)).toEqual(["gmail-thread:sent-followup"]);

    const detail = await service.getThread("gmail-thread:sent-followup");
    expect(detail?.drafts).toHaveLength(1);
    expect(detail?.drafts[0]?.subject).toBe("Re: Proposal review");
    expect(detail?.drafts[0]?.body).toContain("Just following up");
  });

  it("filters threads by suggested proposals and open commitments", async () => {
    await service.summarizeThread("gmail-thread:alpha");
    await service.extractCommitments("gmail-thread:alpha");

    const queueThreads = await service.listThreads({ hasSuggestedProposal: true });
    expect(queueThreads.map((thread) => thread.id)).toContain("gmail-thread:alpha");

    const commitmentThreads = await service.listThreads({ hasOpenCommitment: true });
    expect(commitmentThreads.map((thread) => thread.id)).toContain("gmail-thread:alpha");
  });

  it("creates a follow-up task when a commitment is accepted and syncs done/dismissed states", async () => {
    const workspaceId = (await core.getDefaultCompany()).defaultWorkspaceId!;

    const commitmentId = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_commitments
        (id, thread_id, message_id, title, due_at, state, owner_email, source_excerpt, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      commitmentId,
      "gmail-thread:alpha",
      null,
      "Send the revised launch plan",
      now + 24 * 60 * 60 * 1000,
      "suggested",
      "alex@acme.com",
      "Please send the revised launch plan by tomorrow.",
      JSON.stringify({}),
      now,
      now,
    );

    const { TaskStore: TaskRepository } = await import("../../database/repositories");
    const taskRepo = new TaskRepository(db);

    const accepted = await service.updateCommitmentState(commitmentId, "accepted");
    expect(accepted?.state).toBe("accepted");
    expect(accepted?.followUpTaskId).toBeTruthy();

    const acceptedTask = taskRepo.findById(accepted?.followUpTaskId || "");
    expect(acceptedTask?.title).toContain("Follow up:");
    expect(acceptedTask?.workspaceId).toBe(workspaceId);
    expect(acceptedTask?.status).toBe("pending");
    expect(acceptedTask?.dueDate).toBe(now + 24 * 60 * 60 * 1000);

    const done = await service.updateCommitmentState(commitmentId, "done");
    expect(done?.state).toBe("done");
    expect(taskRepo.findById(accepted?.followUpTaskId || "")?.status).toBe("completed");
    await service.updateCommitmentState(commitmentId, "dismissed");
    expect(taskRepo.findById(accepted!.followUpTaskId!)).toMatchObject({
      status: "completed",
      runRevision: 1,
    });

    const dismissedCommitmentId = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_commitments
        (id, thread_id, message_id, title, due_at, state, owner_email, source_excerpt, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      dismissedCommitmentId,
      "gmail-thread:alpha",
      null,
      "Confirm the meeting time",
      null,
      "suggested",
      "alex@acme.com",
      "Please confirm the meeting time.",
      JSON.stringify({}),
      now,
      now,
    );

    const dismissedAccepted = await service.updateCommitmentState(
      dismissedCommitmentId,
      "accepted",
    );
    expect(dismissedAccepted?.followUpTaskId).toBeTruthy();
    await service.updateCommitmentState(dismissedCommitmentId, "dismissed");
    expect(taskRepo.findById(dismissedAccepted?.followUpTaskId || "")?.status).toBe("cancelled");
    await service.updateCommitmentState(dismissedCommitmentId, "done");
    expect(taskRepo.findById(dismissedAccepted!.followUpTaskId!)).toMatchObject({
      status: "cancelled",
      runRevision: 1,
    });
  });

  it("leaves a started or interrupted reminder under the task run's control", async () => {
    const commitmentId = randomUUID();
    db.prepare(`INSERT INTO mailbox_commitments
      (id, thread_id, title, state, metadata_json, created_at, updated_at)
      VALUES (?, 'gmail-thread:alpha', 'Review plan', 'suggested', '{}', ?, ?)`).run(
      commitmentId,
      now,
      now,
    );
    const { TaskStore } = await import("../../database/repositories");
    const tasks = new TaskStore(db);
    const accepted = await service.updateCommitmentState(commitmentId, "accepted");
    const id = accepted!.followUpTaskId!;
    expect(tasks.transition(tasks.findById(id)!, { status: "executing" })).toBe(true);
    await service.updateCommitmentState(commitmentId, "dismissed");
    expect(tasks.findById(id)?.status).toBe("executing");
    expect(
      tasks.transition(tasks.findById(id)!, {
        status: "interrupted",
        outcomeReason: "tool_outcome_unknown",
      }),
    ).toBe(true);
    await service.updateCommitmentState(commitmentId, "done");
    expect(tasks.findById(id)).toMatchObject({
      status: "interrupted",
      outcomeReason: "tool_outcome_unknown",
    });
  });

  it("sorts threads by recency or priority when requested", async () => {
    const older = now - 5 * 60 * 60 * 1000;
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:beta",
      "gmail:test@example.com",
      "beta",
      "gmail",
      "Priority follow-up",
      "Old but urgent",
      JSON.stringify([{ email: "sam@acme.com", name: "Sam" }]),
      JSON.stringify(["IMPORTANT"]),
      "priority",
      95,
      90,
      1,
      1,
      0,
      0,
      1,
      1,
      older,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:beta",
      "m-beta-1",
      "outgoing",
      "Test User",
      "test@example.com",
      JSON.stringify([{ email: "sam@acme.com", name: "Sam" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Re: Priority follow-up",
      "Old but urgent",
      "Following up on the item you sent.",
      older,
      0,
      JSON.stringify({}),
      now,
      now,
    );

    const recentThreads = await service.listThreads({ mailboxView: "all", sortBy: "recent" });
    expect(recentThreads[0]?.id).toBe("gmail-thread:alpha");

    const priorityThreads = await service.listThreads({ mailboxView: "all", sortBy: "priority" });
    expect(priorityThreads[0]?.id).toBe("gmail-thread:beta");

    const inboxThreads = await service.listThreads({ mailboxView: "inbox" });
    expect(inboxThreads.map((thread) => thread.id)).not.toContain("gmail-thread:beta");

    const sentThreads = await service.listThreads({ mailboxView: "sent" });
    expect(sentThreads.map((thread) => thread.id)).toContain("gmail-thread:beta");
  });

  it("applies the unread filter when requested", async () => {
    const unreadThreads = await service.listThreads({ unreadOnly: true });
    expect(unreadThreads.every((thread) => thread.unreadCount > 0)).toBe(true);
  });

  it("filters threads by mailbox account when requested", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap:user@msn.com",
      "imap",
      "user@msn.com",
      "MSN Mail",
      "connected",
      JSON.stringify(["send", "mark_read"]),
      null,
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap-thread:msn-alpha",
      "imap:user@msn.com",
      "msn-alpha",
      "imap",
      "MSN follow-up",
      "Need a reply from Outlook inbox",
      JSON.stringify([{ email: "owner@contoso.com", name: "Owner" }]),
      JSON.stringify([]),
      "follow_up",
      60,
      55,
      1,
      0,
      0,
      0,
      1,
      1,
      now - 30 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "imap-thread:msn-alpha",
      "901",
      "incoming",
      "Owner",
      "owner@contoso.com",
      JSON.stringify([{ email: "user@msn.com", name: "MSN Mail" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "MSN follow-up",
      "Need a reply from Outlook inbox",
      "Can you respond from the MSN account?",
      now - 30 * 60 * 1000,
      1,
      JSON.stringify({}),
      now,
      now,
    );

    const gmailThreads = await service.listThreads({ accountId: "gmail:test@example.com" });
    expect(gmailThreads.map((thread) => thread.id)).toEqual(["gmail-thread:alpha"]);

    const imapThreads = await service.listThreads({ accountId: "imap:user@msn.com" });
    expect(imapThreads.map((thread) => thread.id)).toEqual(["imap-thread:msn-alpha"]);
  });

  it("limits responsibility mailbox reads to a configured account and omits relationship research", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap:other@example.com",
      "imap",
      "other@example.com",
      "Other Mailbox",
      "connected",
      JSON.stringify(["threads"]),
      null,
      now,
      now,
      now,
    );

    const gmailThreads = await service.listThreadsForAccount("gmail:test@example.com", {
      accountId: "imap:other@example.com",
      mailboxView: "all",
    });
    expect(gmailThreads.length).toBeGreaterThan(0);
    expect(gmailThreads.every((thread) => thread.accountId === "gmail:test@example.com")).toBe(
      true,
    );

    const researchContact = vi.spyOn(service, "researchContact");
    const detail = await service.getThreadForAccount(
      "gmail-thread:alpha",
      "gmail:test@example.com",
    );
    expect(detail?.messages).toHaveLength(2);
    expect(detail).not.toHaveProperty("research");
    expect(detail).not.toHaveProperty("contactMemory");
    expect(detail).not.toHaveProperty("drafts");
    expect(detail).not.toHaveProperty("proposals");
    expect(researchContact).not.toHaveBeenCalled();
    await expect(
      service.getThreadForAccount("gmail-thread:alpha", "imap:other@example.com"),
    ).resolves.toBeNull();
    await expect(
      service.listThreadsForAccount("imap:missing@example.com", { mailboxView: "all" }),
    ).rejects.toThrow("selected mailbox account is unavailable");
  });

  it("normalizes structured IMAP addresses and html content from the email client", () => {
    const normalized = (service as unknown as MailboxServiceHooks).normalizeImapThreads(
      "imap:user@msn.com",
      "user@msn.com",
      [
        {
          uid: 901,
          messageId: "msg-901@example.com",
          from: {
            name: "Microsoft account team",
            address: "account-security-noreply@accountprotection.microsoft.com",
          },
          to: [{ name: "Recipient", address: "user@msn.com" }],
          subject: "Microsoft hesabınıza yeni uygulamalar bağlandı",
          html: "<p>MSN Mail App, test</p><p>Review this sign-in.</p>",
          date: new Date(now).toISOString(),
          isRead: false,
        },
      ],
    );

    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.id).toBe("imap-thread:message:3090ad3d96cdf4b4925a38b1");
    expect(normalized[0]?.participants).toEqual([
      {
        email: "account-security-noreply@accountprotection.microsoft.com",
        name: "Microsoft account team",
      },
    ]);
    expect(normalized[0]?.messages[0]?.from).toEqual({
      email: "account-security-noreply@accountprotection.microsoft.com",
      name: "Microsoft account team",
    });
    expect(normalized[0]?.messages[0]?.to).toEqual([
      {
        email: "user@msn.com",
        name: "Recipient",
      },
    ]);
    expect(normalized[0]?.messages[0]?.body).toBe("MSN Mail App, test\n\nReview this sign-in.");
    expect(normalized[0]?.messages[0]?.bodyHtml).toContain("<p>MSN Mail App, test</p>");
    expect(normalized[0]?.messages[0]?.metadata).toMatchObject({
      imapUid: 901,
      rfcMessageId: "msg-901@example.com",
    });
  });

  it("keeps repeated standalone IMAP transactional emails as separate local threads", () => {
    const normalized = (service as unknown as MailboxServiceHooks).normalizeImapThreads(
      "imap:user@msn.com",
      "user@msn.com",
      [
        {
          uid: 901,
          messageId: "apple-invoice-march@example.com",
          from: { name: "Apple", address: "no_reply@email.apple.com" },
          to: [{ name: "Recipient", address: "user@msn.com" }],
          subject: "Your invoice from Apple.",
          text: "Invoice 28 March 2026",
          date: "2026-03-28T23:06:26.000Z",
          isRead: true,
        },
        {
          uid: 902,
          messageId: "apple-invoice-april@example.com",
          from: { name: "Apple", address: "no_reply@email.apple.com" },
          to: [{ name: "Recipient", address: "user@msn.com" }],
          subject: "Your invoice from Apple.",
          text: "Invoice 28 April 2026",
          date: "2026-04-28T17:11:26.000Z",
          isRead: true,
        },
      ],
    );

    expect(normalized).toHaveLength(2);
    expect(normalized.map((thread) => thread.messages)).toEqual([
      [expect.objectContaining({ providerMessageId: "901" })],
      [expect.objectContaining({ providerMessageId: "902" })],
    ]);
  });

  it("groups IMAP replies when reference headers identify a conversation", () => {
    const normalized = (service as unknown as MailboxServiceHooks).normalizeImapThreads(
      "imap:user@msn.com",
      "user@msn.com",
      [
        {
          uid: 901,
          messageId: "root@example.com",
          from: { name: "Sender", address: "sender@example.com" },
          to: [{ name: "Recipient", address: "user@msn.com" }],
          subject: "Project update",
          text: "Root message",
          date: "2026-04-28T10:00:00.000Z",
          isRead: true,
        },
        {
          uid: 902,
          messageId: "reply@example.com",
          inReplyTo: "root@example.com",
          references: ["root@example.com"],
          from: { name: "Sender", address: "sender@example.com" },
          to: [{ name: "Recipient", address: "user@msn.com" }],
          subject: "Re: Project update",
          text: "Reply message",
          date: "2026-04-28T10:05:00.000Z",
          isRead: false,
        },
      ],
    );

    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.id).toBe("imap-thread:conversation:7988c5c046ac0d336fdf3502");
    expect(normalized[0]?.messages.map((message) => message.providerMessageId)).toEqual([
      "901",
      "902",
    ]);
  });

  it("recovers a legacy IMAP message-id and marks the thread read", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap:user@msn.com",
      "imap",
      "user@msn.com",
      "MSN Mail",
      "connected",
      JSON.stringify(["send", "mark_read"]),
      null,
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap-thread:legacy-mark-read",
      "imap:user@msn.com",
      "legacy-mark-read",
      "imap",
      "Legacy IMAP thread",
      "Unread message synced before UID metadata existed.",
      JSON.stringify([{ email: "sender@example.com", name: "Sender" }]),
      JSON.stringify([]),
      "other",
      35,
      22,
      0,
      0,
      0,
      0,
      1,
      1,
      now - 5 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    const legacyMessageRowId = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      legacyMessageRowId,
      "imap-thread:legacy-mark-read",
      "legacy-message-id@example.com",
      "incoming",
      "Sender",
      "sender@example.com",
      JSON.stringify([{ email: "user@msn.com", name: "MSN Mail" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Legacy IMAP thread",
      "Unread message synced before UID metadata existed.",
      "Please mark this thread as read.",
      now - 5 * 60 * 1000,
      1,
      JSON.stringify({}),
      now,
      now,
    );

    const findByTypeSpy = vi.spyOn((service as Any).channelRepo, "findByType").mockReturnValue({
      id: "email-channel",
      enabled: true,
      config: {
        protocol: "imap-smtp",
        authMethod: "oauth",
        oauthProvider: "microsoft",
        oauthClientId: "client-id",
        refreshToken: "refresh-token",
      },
    } as never);
    const markMessageIdAsRead = vi.fn().mockResolvedValue(901);
    const createStandardEmailClientSpy = vi
      .spyOn(service as Any, "createStandardEmailClient")
      .mockReturnValue({
        markMessageIdAsRead,
      } as never);

    try {
      await expect(
        service.applyAction({
          threadId: "imap-thread:legacy-mark-read",
          type: "mark_read",
        }),
      ).resolves.toMatchObject({
        success: true,
        action: "mark_read",
        threadId: "imap-thread:legacy-mark-read",
      });

      expect(markMessageIdAsRead).toHaveBeenCalledWith("legacy-message-id@example.com");

      const messageRow = db
        .prepare("SELECT is_unread, metadata_json FROM mailbox_messages WHERE id = ?")
        .get(legacyMessageRowId) as { is_unread: number; metadata_json: string | null };
      expect(messageRow.is_unread).toBe(0);
      expect(JSON.parse(messageRow.metadata_json || "{}")).toMatchObject({
        imapUid: 901,
        rfcMessageId: "legacy-message-id@example.com",
      });

      const threadRow = db
        .prepare("SELECT unread_count FROM mailbox_threads WHERE id = ?")
        .get("imap-thread:legacy-mark-read") as { unread_count: number };
      expect(threadRow.unread_count).toBe(0);
    } finally {
      createStandardEmailClientSpy.mockRestore();
      findByTypeSpy.mockRestore();
    }
  });

  it("does not mark IMAP thread read locally when the remote Outlook write fails", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap:user@msn.com",
      "imap",
      "user@msn.com",
      "MSN Mail",
      "connected",
      JSON.stringify(["send", "mark_read"]),
      null,
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap-thread:outlook-mark-read-failure",
      "imap:user@msn.com",
      "outlook-mark-read-failure",
      "imap",
      "Outlook thread",
      "Unread Outlook message.",
      JSON.stringify([{ email: "sender@example.com", name: "Sender" }]),
      JSON.stringify([]),
      "other",
      35,
      22,
      0,
      0,
      0,
      0,
      1,
      1,
      now - 5 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    const messageRowId = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      messageRowId,
      "imap-thread:outlook-mark-read-failure",
      "outlook-message-id@example.com",
      "incoming",
      "Sender",
      "sender@example.com",
      JSON.stringify([{ email: "user@msn.com", name: "MSN Mail" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Outlook thread",
      "Unread Outlook message.",
      "Please mark this thread as read.",
      now - 5 * 60 * 1000,
      1,
      JSON.stringify({}),
      now,
      now,
    );

    const findByTypeSpy = vi.spyOn((service as Any).channelRepo, "findByType").mockReturnValue({
      id: "email-channel",
      enabled: true,
      config: { protocol: "imap-smtp" },
    } as never);
    const markMessageIdAsRead = vi
      .fn()
      .mockRejectedValue(new AggregateError([], "Unknown system error -64534"));
    const createStandardEmailClientSpy = vi
      .spyOn(service as Any, "createStandardEmailClient")
      .mockReturnValue({
        markMessageIdAsRead,
      } as never);

    try {
      try {
        await service.applyAction({
          threadId: "imap-thread:outlook-mark-read-failure",
          type: "mark_read",
        });
        throw new Error("Expected mark_read to fail");
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain(
          "Mailbox provider connection failed while applying mark_read",
        );
        expect((error as Any).cause).toBeUndefined();
      }

      expect(markMessageIdAsRead).toHaveBeenCalledWith("outlook-message-id@example.com");

      const messageRow = db
        .prepare("SELECT is_unread FROM mailbox_messages WHERE id = ?")
        .get(messageRowId) as { is_unread: number };
      expect(messageRow.is_unread).toBe(1);

      const threadRow = db
        .prepare("SELECT unread_count FROM mailbox_threads WHERE id = ?")
        .get("imap-thread:outlook-mark-read-failure") as { unread_count: number };
      expect(threadRow.unread_count).toBe(1);
    } finally {
      createStandardEmailClientSpy.mockRestore();
      findByTypeSpy.mockRestore();
    }
  });

  it("reports missing Google Workspace tokens as an authorization issue, not a mail-server connection failure", async () => {
    try {
      await service.applyAction({
        threadId: "gmail-thread:alpha",
        type: "mark_read",
      });
      throw new Error("Expected mark_read to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(
        "Mailbox action mark_read needs mailbox authorization",
      );
      expect((error as Error).message).toContain("Google Workspace access token not configured");
      expect((error as Error).message).not.toContain("could not reach the gmail mail server");
    }
  });

  it("refreshes Microsoft Graph read-state tokens without requesting send scope", async () => {
    const findByIdSpy = vi.spyOn((service as Any).channelRepo, "findById").mockReturnValue({
      id: "email-channel",
      type: "email",
      enabled: true,
      config: {
        authMethod: "oauth",
        oauthProvider: "microsoft",
        oauthClientId: "client-id",
        refreshToken: "refresh-token",
        oauthTenant: "consumers",
      },
    } as never);
    const updateSpy = vi
      .spyOn((service as Any).channelRepo, "update")
      .mockReturnValue(undefined as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      text: async () =>
        JSON.stringify({
          access_token: "graph-token",
          refresh_token: "next-refresh-token",
          expires_in: 3600,
          scope: MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES.join(" "),
        }),
    } as Response);

    try {
      await expect(
        (service as Any).getMicrosoftGraphAccessToken(
          "email-channel",
          MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES,
        ),
      ).resolves.toBe("graph-token");

      const body = String(fetchSpy.mock.calls[0]?.[1]?.body || "");
      const params = new URLSearchParams(body);
      expect(params.get("scope")).toBe(MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES.join(" "));
      expect(params.get("scope")).not.toContain("Mail.Send");
      expect(updateSpy).toHaveBeenCalledWith(
        "email-channel",
        expect.objectContaining({
          config: expect.objectContaining({
            microsoftGraphTokenScopes: [...MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES],
          }),
        }),
      );
    } finally {
      fetchSpy.mockRestore();
      updateSpy.mockRestore();
      findByIdSpy.mockRestore();
    }
  });

  it("syncs Microsoft Graph mail with read/write scopes instead of send scope", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, classification_initial_batch_at, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "outlook-graph:outlook-user@example.com",
      "outlook_graph",
      "outlook-user@example.com",
      "outlook-user@example.com",
      "connected",
      JSON.stringify(["sync", "provider_search", "mark_read", "mark_unread"]),
      null,
      now,
      now,
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "outlook-graph-thread:junk-conv",
      "outlook-graph:outlook-user@example.com",
      "junk-conv",
      "outlook_graph",
      "Junk",
      "Spam",
      JSON.stringify([{ email: "spam@example.com", name: "Spam" }]),
      JSON.stringify([]),
      "other",
      5,
      0,
      0,
      0,
      0,
      0,
      1,
      1,
      now,
      now,
      JSON.stringify({}),
      now,
      now,
    );
    const graphRequestSpy = vi
      .spyOn(service as Any, "microsoftGraphRequest")
      .mockImplementation(async (_channelId: string, options: Any) => {
        if (options.path === "/me/mailFolders") {
          return { value: [] };
        }
        if (options.path === "/me/mailFolders/inbox/messages") {
          return { value: [] };
        }
        if (options.path === "/me/mailFolders/junkemail/messages") {
          return { value: [{ id: "junk-message", conversationId: "junk-conv" }] };
        }
        throw new Error(`Unexpected Graph path: ${options.path}`);
      });

    try {
      await (service as Any).syncMicrosoftGraphEmailChannel(
        "email-channel",
        {
          authMethod: "oauth",
          oauthProvider: "microsoft",
          email: "outlook-user@example.com",
          displayName: "outlook-user@example.com",
        },
        25,
      );

      const syncCalls = graphRequestSpy.mock.calls
        .map((call) => call[1] as Any)
        .filter((options) => options.path === "/me/mailFolders/inbox/messages");
      expect(syncCalls).toHaveLength(2);
      for (const options of syncCalls) {
        expect(options.scopes).toEqual(MICROSOFT_EMAIL_GRAPH_READWRITE_SCOPES);
        expect(options.scopes).not.toContain("https://graph.microsoft.com/Mail.Send");
      }
      expect(graphRequestSpy.mock.calls.map((call) => (call[1] as Any).path)).not.toContain(
        "/me/messages",
      );
      const junkRow = db
        .prepare("SELECT local_inbox_hidden FROM mailbox_threads WHERE id = ?")
        .get("outlook-graph-thread:junk-conv") as { local_inbox_hidden: number };
      expect(junkRow.local_inbox_hidden).toBe(1);
    } finally {
      graphRequestSpy.mockRestore();
    }
  });

  it("preserves local read state for the same IMAP message on later sync", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap:user@msn.com",
      "imap",
      "user@msn.com",
      "MSN Mail",
      "connected",
      JSON.stringify(["send", "mark_read"]),
      null,
      now,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap-thread:local-read-preserved",
      "imap:user@msn.com",
      "local-read-preserved",
      "imap",
      "Outlook thread",
      "Already opened locally.",
      JSON.stringify([{ email: "sender@example.com", name: "Sender" }]),
      JSON.stringify([]),
      "other",
      35,
      22,
      0,
      0,
      0,
      1,
      0,
      1,
      now - 5 * 60 * 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );

    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap-message:local-read-preserved",
      "imap-thread:local-read-preserved",
      "provider-message-1",
      "incoming",
      "Sender",
      "sender@example.com",
      JSON.stringify([{ email: "user@msn.com", name: "MSN Mail" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Outlook thread",
      "Already opened locally.",
      "This has already been opened locally.",
      now - 5 * 60 * 1000,
      0,
      JSON.stringify({}),
      now,
      now,
    );

    await (service as Any).upsertThread({
      id: "imap-thread:local-read-preserved",
      accountId: "imap:user@msn.com",
      provider: "imap",
      providerThreadId: "local-read-preserved",
      subject: "Outlook thread",
      snippet: "Server still says unread.",
      participants: [{ email: "sender@example.com", name: "Sender" }],
      labels: [],
      category: "other",
      priorityScore: 35,
      urgencyScore: 22,
      needsReply: false,
      staleFollowup: false,
      cleanupCandidate: false,
      handled: false,
      unreadCount: 1,
      lastMessageAt: now - 4 * 60 * 1000,
      messages: [
        {
          id: "imap-message:local-read-preserved",
          providerMessageId: "provider-message-1",
          direction: "incoming",
          from: { email: "sender@example.com", name: "Sender" },
          to: [{ email: "user@msn.com", name: "MSN Mail" }],
          cc: [],
          bcc: [],
          subject: "Outlook thread",
          snippet: "Server still says unread.",
          body: "Server still says unread.",
          receivedAt: now - 4 * 60 * 1000,
          unread: true,
        },
      ],
    });

    const threadRow = db
      .prepare("SELECT unread_count FROM mailbox_threads WHERE id = ?")
      .get("imap-thread:local-read-preserved") as { unread_count: number };
    const messageRow = db
      .prepare("SELECT is_unread FROM mailbox_messages WHERE id = ?")
      .get("imap-message:local-read-preserved") as { is_unread: number };

    expect(threadRow.unread_count).toBe(0);
    expect(messageRow.is_unread).toBe(0);
  });

  it("does not treat onboarding or automated mail as priority follow-up", async () => {
    const normalized = (service as unknown as MailboxServiceHooks).normalizeGmailThread(
      "gmail:test@example.com",
      "test@example.com",
      {
        id: "thread-onboarding",
        messages: [
          {
            id: "m-onboarding",
            internalDate: String(now - 3 * 60 * 60 * 1000),
            snippet: "Get started fast and see what's possible.",
            labelIds: [],
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "Subject", value: "Welcome to your Google Cloud Free Trial" },
                { name: "From", value: "Google Cloud <googlecloud-noreply@google.com>" },
                { name: "To", value: "Test User <test@example.com>" },
              ],
              body: {
                data: Buffer.from(
                  "Welcome to Google Cloud. Get started with your free trial credits today. This inbox is not monitored.",
                )
                  .toString("base64")
                  .replace(/\+/g, "-")
                  .replace(/\//g, "_")
                  .replace(/=+$/, ""),
              },
            },
          },
        ],
      },
    );

    expect(normalized.category).toBe("other");
    expect(normalized.needsReply).toBe(false);
    expect(normalized.staleFollowup).toBe(false);
    expect(normalized.priorityScore).toBeLessThan(35);
  });

  it.each([
    {
      threadId: "thread-amazon-revision",
      subject: "Revision to Your Amazon.com Account",
      from: "account-update@amazon.com",
      body: "Thanks for visiting Amazon.com! Per your request, we have updated your mobile phone information. Should you need to contact us for any reason, please know that we can give out order information only to the name and e-mail address associated with your account.",
    },
    {
      threadId: "thread-amazon-passkey",
      subject: "Passkey added to your account",
      from: "account-update@amazon.com",
      body: "Thanks for visiting Amazon! You have successfully added a passkey to your account. If you have questions, please contact us.",
    },
    {
      threadId: "thread-amazon-kdp",
      subject: "Recent update to your Kindle Direct Publishing account",
      from: "kdp-noreply@amazon.com",
      body: "Hello, we are sending this update to let you know your account settings have changed. This inbox is not monitored.",
    },
  ])(
    "does not classify transactional Amazon notifications as reply-needed",
    async ({ threadId, subject, from, body }) => {
      const normalized = (service as unknown as MailboxServiceHooks).normalizeGmailThread(
        "gmail:test@example.com",
        "test@example.com",
        {
          id: threadId,
          messages: [
            {
              id: `${threadId}-message`,
              internalDate: String(now - 2 * 60 * 60 * 1000),
              snippet: body.slice(0, 80),
              labelIds: [],
              payload: {
                mimeType: "text/plain",
                headers: [
                  { name: "Subject", value: subject },
                  { name: "From", value: `Amazon <${from}>` },
                  { name: "To", value: "Test User <test@example.com>" },
                ],
                body: {
                  data: Buffer.from(body)
                    .toString("base64")
                    .replace(/\+/g, "-")
                    .replace(/\//g, "_")
                    .replace(/=+$/, ""),
                },
              },
            },
          ],
        },
      );

      expect(normalized.needsReply).toBe(false);
      expect(normalized.category).toBe("other");
      expect(normalized.staleFollowup).toBe(false);
    },
  );

  it("persists LLM mailbox classifications and stores their provenance", async () => {
    const factoryModule = await import("../../agent/llm/provider-factory");
    const loadSettingsSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "loadSettings")
      .mockReturnValue({
        providerType: "openai",
        modelKey: "gpt-4o-mini",
        openai: {
          model: "gpt-4o-mini",
          automatedTaskModelKey: "gpt-4o-mini",
          cheapModelKey: "gpt-4o-mini",
        },
      } as never);
    const routingSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "getProviderRoutingSettings")
      .mockReturnValue({
        profileRoutingEnabled: true,
        preferStrongForVerification: false,
        strongModelKey: "gpt-4o",
        cheapModelKey: "gpt-4o-mini",
        automatedTaskModelKey: "gpt-4o-mini",
      });
    const resolveSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "resolveTaskModelSelection")
      .mockReturnValue({
        providerType: "openai",
        modelId: "gpt-4o-mini",
        modelKey: "gpt-4o-mini",
        llmProfileUsed: "cheap",
        resolvedModelKey: "gpt-4o-mini",
        modelSource: "profile_model",
        warnings: [],
      });
    const createProviderSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "createProvider")
      .mockReturnValue({
        type: "openai",
        createMessage: async () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                category: "updates",
                needsReply: false,
                priorityScore: 12,
                urgencyScore: 4,
                staleFollowup: false,
                cleanupCandidate: false,
                handled: true,
                confidence: 0.94,
                rationale: "Transactional notice with no reply requested.",
                labels: ["transactional", "account"],
              }),
            },
          ],
          stopReason: "end_turn",
          usage: { inputTokens: 100, outputTokens: 30 },
        }),
      } as never);

    try {
      const result = await service.reclassifyThread("gmail-thread:alpha");
      expect(result.reclassifiedThreads).toBe(1);

      const row = db
        .prepare(
          `SELECT category, needs_reply, priority_score, urgency_score, classification_state,
                  classification_model_key, classification_prompt_version, classification_confidence,
                  classification_fingerprint, classification_json
           FROM mailbox_threads
           WHERE id = ?`,
        )
        .get("gmail-thread:alpha") as {
        category: string;
        needs_reply: number;
        priority_score: number;
        urgency_score: number;
        classification_state: string;
        classification_model_key: string | null;
        classification_prompt_version: string | null;
        classification_confidence: number;
        classification_fingerprint: string | null;
        classification_json: string | null;
      };

      expect(row.category).toBe("updates");
      expect(row.needs_reply).toBe(0);
      expect(row.priority_score).toBe(12);
      expect(row.urgency_score).toBe(4);
      expect(row.classification_state).toBe("classified");
      expect(row.classification_model_key).toBe("gpt-4o-mini");
      expect(row.classification_prompt_version).toBe("v3");
      expect(row.classification_confidence).toBeGreaterThan(0.9);
      expect(row.classification_fingerprint).toBeTruthy();
      expect(row.classification_json).toContain("transactional");

      const usageRow = db
        .prepare(
          `SELECT source_kind, model_key, input_tokens, output_tokens, success
           FROM llm_call_events
           WHERE source_kind = 'mailbox_classification'
           ORDER BY timestamp DESC
           LIMIT 1`,
        )
        .get() as {
        source_kind: string;
        model_key: string | null;
        input_tokens: number;
        output_tokens: number;
        success: number;
      };
      expect(usageRow.source_kind).toBe("mailbox_classification");
      expect(usageRow.model_key).toBe("gpt-4o-mini");
      expect(usageRow.input_tokens).toBe(100);
      expect(usageRow.output_tokens).toBe(30);
      expect(usageRow.success).toBe(1);
    } finally {
      loadSettingsSpy.mockRestore();
      routingSpy.mockRestore();
      resolveSpy.mockRestore();
      createProviderSpy.mockRestore();
    }
  });

  it("uses the configured cheap profile model for ChatGPT subscription mailbox classifications", async () => {
    const factoryModule = await import("../../agent/llm/provider-factory");
    const loadSettingsSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "loadSettings")
      .mockReturnValue({
        providerType: "openai",
        modelKey: "gpt-5.5",
        openai: {
          authMethod: "oauth",
          accessToken: "access-token",
          refreshToken: "refresh-token",
          model: "gpt-5.5",
          profileRoutingEnabled: true,
          strongModelKey: "gpt-5.5",
          cheapModelKey: "gpt-5.4-mini",
        },
      } as never);
    const createMessage = vi.fn(async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            category: "updates",
            todayBucket: "good_to_know",
            domainCategory: "ops",
            needsReply: false,
            priorityScore: 18,
            urgencyScore: 6,
            staleFollowup: false,
            cleanupCandidate: false,
            handled: true,
            confidence: 0.92,
            rationale: "Informational update with no action requested.",
            labels: ["update"],
          }),
        },
      ],
      stopReason: "end_turn",
      usage: { inputTokens: 80, outputTokens: 24 },
    }));
    const createProviderSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "createProvider")
      .mockReturnValue({
        type: "openai",
        createMessage,
      } as never);

    try {
      const result = await service.reclassifyThread("gmail-thread:alpha");
      expect(result.reclassifiedThreads).toBe(1);
      expect(createProviderSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "openai",
          model: "gpt-5.4-mini",
        }),
      );
      expect(createMessage).toHaveBeenCalledWith(
        expect.objectContaining({ model: "gpt-5.4-mini" }),
      );

      const row = db
        .prepare(
          `SELECT classification_model_key
           FROM mailbox_threads
           WHERE id = ?`,
        )
        .get("gmail-thread:alpha") as { classification_model_key: string | null };
      expect(row.classification_model_key).toBe("gpt-5.4-mini");
    } finally {
      loadSettingsSpy.mockRestore();
      createProviderSpy.mockRestore();
    }
  });

  it("falls back conservatively when the model output is low confidence", async () => {
    const factoryModule = await import("../../agent/llm/provider-factory");
    const loadSettingsSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "loadSettings")
      .mockReturnValue({
        providerType: "openai",
        modelKey: "gpt-4o-mini",
        openai: {
          model: "gpt-4o-mini",
          automatedTaskModelKey: "gpt-4o-mini",
          cheapModelKey: "gpt-4o-mini",
        },
      } as never);
    vi.spyOn(factoryModule.LLMProviderFactory, "getProviderRoutingSettings").mockReturnValue({
      profileRoutingEnabled: true,
      preferStrongForVerification: false,
      strongModelKey: "gpt-4o",
      cheapModelKey: "gpt-4o-mini",
      automatedTaskModelKey: "gpt-4o-mini",
    });
    vi.spyOn(factoryModule.LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "openai",
      modelId: "gpt-4o-mini",
      modelKey: "gpt-4o-mini",
      llmProfileUsed: "cheap",
      resolvedModelKey: "gpt-4o-mini",
      modelSource: "profile_model",
      warnings: [],
    });
    vi.spyOn(factoryModule.LLMProviderFactory, "createProvider").mockReturnValue({
      type: "openai",
      createMessage: async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              category: "priority",
              needsReply: true,
              priorityScore: 97,
              urgencyScore: 91,
              staleFollowup: true,
              cleanupCandidate: false,
              handled: false,
              confidence: 0.12,
              rationale: "Not sure, maybe needs a reply?",
              labels: ["uncertain"],
            }),
          },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 100, outputTokens: 30 },
      }),
    } as never);

    try {
      await service.reclassifyThread("gmail-thread:alpha");

      const row = db
        .prepare(
          `SELECT category, needs_reply, priority_score, urgency_score, classification_confidence
           FROM mailbox_threads
           WHERE id = ?`,
        )
        .get("gmail-thread:alpha") as {
        category: string;
        needs_reply: number;
        priority_score: number;
        urgency_score: number;
        classification_confidence: number;
      };

      expect(row.category).toBe("other");
      expect(row.needs_reply).toBe(0);
      expect(row.priority_score).toBeLessThan(20);
      expect(row.urgency_score).toBeLessThan(20);
      expect(row.classification_confidence).toBeLessThan(0.2);
    } finally {
      loadSettingsSpy.mockRestore();
    }
  });

  it("does not auto-reclassify already classified threads during sync", async () => {
    const factoryModule = await import("../../agent/llm/provider-factory");
    const loadSettingsSpy = vi
      .spyOn(factoryModule.LLMProviderFactory, "loadSettings")
      .mockReturnValue({
        providerType: "openai",
        modelKey: "gpt-4o-mini",
        openai: {
          model: "gpt-4o-mini",
          automatedTaskModelKey: "gpt-4o-mini",
          cheapModelKey: "gpt-4o-mini",
        },
      } as never);
    vi.spyOn(factoryModule.LLMProviderFactory, "getProviderRoutingSettings").mockReturnValue({
      profileRoutingEnabled: true,
      preferStrongForVerification: false,
      strongModelKey: "gpt-4o",
      cheapModelKey: "gpt-4o-mini",
      automatedTaskModelKey: "gpt-4o-mini",
    });
    vi.spyOn(factoryModule.LLMProviderFactory, "resolveTaskModelSelection").mockReturnValue({
      providerType: "openai",
      modelId: "gpt-4o-mini",
      modelKey: "gpt-4o-mini",
      llmProfileUsed: "cheap",
      resolvedModelKey: "gpt-4o-mini",
      modelSource: "profile_model",
      warnings: [],
    });
    vi.spyOn(factoryModule.LLMProviderFactory, "createProvider").mockReturnValue({
      type: "openai",
      createMessage: async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              category: "updates",
              needsReply: false,
              priorityScore: 12,
              urgencyScore: 4,
              staleFollowup: false,
              cleanupCandidate: false,
              handled: true,
              confidence: 0.94,
              rationale: "Transactional notice with no reply requested.",
              labels: ["transactional", "account"],
            }),
          },
        ],
        stopReason: "end_turn",
        usage: { inputTokens: 100, outputTokens: 30 },
      }),
    } as never);

    try {
      await service.reclassifyThread("gmail-thread:alpha");

      const changedThread = (service as unknown as MailboxServiceHooks).normalizeGmailThread(
        "gmail:test@example.com",
        "test@example.com",
        {
          id: "alpha",
          messages: [
            {
              id: "gmail-thread:alpha-message",
              internalDate: String(now - 90 * 60 * 1000),
              snippet: "Updated plan and timing",
              labelIds: [],
              payload: {
                mimeType: "text/plain",
                headers: [
                  { name: "Subject", value: "Q2 launch review" },
                  { name: "From", value: "Alex <alex@acme.com>" },
                  { name: "To", value: "Test User <test@example.com>" },
                ],
                body: {
                  data: Buffer.from(
                    "Can you send the revised launch plan by tomorrow? Please also propose two meeting times for the review, and note the updated timeline.",
                  )
                    .toString("base64")
                    .replace(/\+/g, "-")
                    .replace(/\//g, "_")
                    .replace(/=+$/, ""),
                },
              },
            },
          ],
        },
      );

      const classifiedUpsert = await (service as unknown as MailboxServiceHooks).upsertThread(
        changedThread,
      );
      expect(classifiedUpsert.shouldClassify).toBe(false);

      const newThread = (service as unknown as MailboxServiceHooks).normalizeGmailThread(
        "gmail:test@example.com",
        "test@example.com",
        {
          id: "beta",
          messages: [
            {
              id: "gmail-thread:beta-message",
              internalDate: String(now),
              snippet: "Need approval on the draft",
              labelIds: [],
              payload: {
                mimeType: "text/plain",
                headers: [
                  { name: "Subject", value: "Draft approval" },
                  { name: "From", value: "Jordan <jordan@acme.com>" },
                  { name: "To", value: "Test User <test@example.com>" },
                ],
                body: {
                  data: Buffer.from("Can you review and approve the draft?")
                    .toString("base64")
                    .replace(/\+/g, "-")
                    .replace(/\//g, "_")
                    .replace(/=+$/, ""),
                },
              },
            },
          ],
        },
      );

      const newThreadUpsert = await (service as unknown as MailboxServiceHooks).upsertThread(
        newThread,
      );
      expect(newThreadUpsert.shouldClassify).toBe(true);

      const row = db
        .prepare(
          `SELECT classification_state, classification_model_key, classification_prompt_version, category, needs_reply
           FROM mailbox_threads
           WHERE id = ?`,
        )
        .get("gmail-thread:alpha") as {
        classification_state: string;
        classification_model_key: string | null;
        classification_prompt_version: string | null;
        category: string;
        needs_reply: number;
      };

      expect(row.classification_state).toBe("classified");
      expect(row.classification_model_key).toBe("gpt-4o-mini");
      expect(row.classification_prompt_version).toBe("v3");
      expect(row.category).toBe("updates");
      expect(row.needs_reply).toBe(0);
    } finally {
      loadSettingsSpy.mockRestore();
    }
  });

  it("syncs Gmail and Email channel accounts in the same run", async () => {
    const { GoogleWorkspaceSettingsManager } =
      await import("../../settings/google-workspace-manager");
    const loadSettingsSpy = vi
      .spyOn(GoogleWorkspaceSettingsManager, "loadSettings")
      .mockReturnValue({
        enabled: true,
        accessToken: "token",
        timeoutMs: 20_000,
      } as never);
    const syncGmailSpy = vi.spyOn(service as Any, "syncGmail").mockResolvedValue({
      account: {
        id: "gmail:test@example.com",
        provider: "gmail",
        address: "test@example.com",
        displayName: "Test User",
        status: "connected",
        capabilities: ["threads"],
        lastSyncedAt: now,
      },
      syncedThreads: 2,
      syncedMessages: 4,
    });
    const hasEmailChannelSpy = vi.spyOn(service as Any, "hasEmailChannel").mockReturnValue(true);
    const syncImapSpy = vi.spyOn(service as Any, "syncImap").mockResolvedValue({
      account: {
        id: "imap:user@msn.com",
        provider: "imap",
        address: "user@msn.com",
        displayName: "MSN Mail",
        status: "connected",
        capabilities: ["send", "mark_read"],
        lastSyncedAt: now,
      },
      syncedThreads: 3,
      syncedMessages: 6,
    });
    (service as Any).mailboxAuthSyncBackoffUntil = Date.now() + 15 * 60 * 1000;
    (service as Any).mailboxAuthSyncBackoffKey = "stale-auth-failure";

    try {
      const result = await service.sync(25);
      expect(syncGmailSpy).toHaveBeenCalledWith(25);
      expect(syncImapSpy).toHaveBeenCalledWith(25);
      expect(result.accounts.map((account) => account.id)).toEqual([
        "gmail:test@example.com",
        "imap:user@msn.com",
      ]);
      expect(result.syncedThreads).toBe(5);
      expect(result.syncedMessages).toBe(10);
      expect((service as Any).mailboxAuthSyncBackoffUntil).toBe(0);
      expect((service as Any).mailboxAuthSyncBackoffKey).toBeNull();
    } finally {
      syncImapSpy.mockRestore();
      hasEmailChannelSpy.mockRestore();
      syncGmailSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("hides stale IMAP account records when a Microsoft Graph account exists for the same address", async () => {
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "imap:outlook-user@example.com",
      "imap",
      "outlook-user@example.com",
      "outlook-user@example.com",
      "connected",
      JSON.stringify(["send", "mark_read"]),
      null,
      now - 5 * 24 * 60 * 60 * 1000,
      now,
      now - 5 * 24 * 60 * 60 * 1000,
    );
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "outlook-graph:outlook-user@example.com",
      "outlook_graph",
      "outlook-user@example.com",
      "outlook-user@example.com",
      "connected",
      JSON.stringify(["sync", "provider_search", "mark_read", "mark_unread"]),
      null,
      now,
      now,
      now + 1,
    );

    const status = await service.getSyncStatus();

    expect(status.accounts.map((account) => account.id)).toEqual([
      "outlook-graph:outlook-user@example.com",
      "gmail:test@example.com",
    ]);
    expect(status.statusLabel).toContain("2 accounts synced");
  });

  it("says whether a mailbox is set up to sync from, whatever accounts are stored", async () => {
    const { GoogleWorkspaceSettingsManager } =
      await import("../../settings/google-workspace-manager");
    const loadSettingsSpy = vi.spyOn(GoogleWorkspaceSettingsManager, "loadSettings");
    try {
      loadSettingsSpy.mockReturnValue({ enabled: false } as never);
      expect((await service.getSyncStatus()).hasMailboxSource).toBe(false);

      // Connected, also with only some of the Gmail permissions.
      loadSettingsSpy.mockReturnValue({
        enabled: true,
        accessToken: "token",
        refreshToken: "refresh-token",
        scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
      } as never);
      expect((await service.getSyncStatus()).hasMailboxSource).toBe(true);

      // Without a sign-in the sync skips Gmail too.
      loadSettingsSpy.mockReturnValue({ enabled: true } as never);
      expect((await service.getSyncStatus()).hasMailboxSource).toBe(false);
    } finally {
      loadSettingsSpy.mockRestore();
    }
  });

  it("downgrades transient Gmail fetch failures without throwing mailbox sync", async () => {
    const { GoogleWorkspaceSettingsManager } =
      await import("../../settings/google-workspace-manager");
    const loadSettingsSpy = vi
      .spyOn(GoogleWorkspaceSettingsManager, "loadSettings")
      .mockReturnValue({
        enabled: true,
        accessToken: "token",
        refreshToken: "refresh-token",
        tokenExpiresAt: now + 60_000,
        timeoutMs: 20_000,
      } as never);
    const syncGmailSpy = vi
      .spyOn(service as Any, "syncGmail")
      .mockRejectedValue(new TypeError("fetch failed"));

    try {
      const result = await service.sync(25);

      expect(syncGmailSpy).toHaveBeenCalledWith(25);
      expect(result.syncedThreads).toBe(0);
      expect(result.accounts).toEqual([
        expect.objectContaining({
          id: "gmail:test@example.com",
          provider: "gmail",
          status: "degraded",
        }),
      ]);

      const status = await service.getSyncStatus();
      expect(status.statusLabel).toContain("Gmail sync temporarily unavailable");
      expect(status.accounts[0]?.status).toBe("degraded");
    } finally {
      syncGmailSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("surfaces every provider failure when no mailbox account can sync", async () => {
    const { GoogleWorkspaceSettingsManager } =
      await import("../../settings/google-workspace-manager");
    const loadSettingsSpy = vi
      .spyOn(GoogleWorkspaceSettingsManager, "loadSettings")
      .mockReturnValue({
        enabled: true,
        accessToken: "token",
        refreshToken: "refresh-token",
        tokenExpiresAt: now + 60_000,
        timeoutMs: 20_000,
      } as never);
    const syncGmailSpy = vi
      .spyOn(service as Any, "syncGmail")
      .mockRejectedValue(new Error("Google Workspace token refresh failed: Bad Request"));
    const hasEmailChannelSpy = vi.spyOn(service as Any, "hasEmailChannel").mockReturnValue(true);
    const syncImapSpy = vi
      .spyOn(service as Any, "syncImap")
      .mockRejectedValue(new Error("Microsoft email OAuth failed: AADSTS70000"));

    try {
      await expect(service.sync(25)).rejects.toThrow(
        "Gmail sync failed: Google Workspace token refresh failed: Bad Request · Email channel sync failed: Microsoft email OAuth failed: AADSTS70000",
      );
      expect((service as Any).syncProgress).toMatchObject({
        phase: "error",
        label:
          "Mailbox sync failed: Gmail sync failed: Google Workspace token refresh failed: Bad Request · Email channel sync failed: Microsoft email OAuth failed: AADSTS70000",
      });
    } finally {
      syncImapSpy.mockRestore();
      hasEmailChannelSpy.mockRestore();
      syncGmailSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("backs off autosync after a transient Gmail fetch failure", async () => {
    const { GoogleWorkspaceSettingsManager } =
      await import("../../settings/google-workspace-manager");
    const loadSettingsSpy = vi
      .spyOn(GoogleWorkspaceSettingsManager, "loadSettings")
      .mockReturnValue({
        enabled: true,
        accessToken: "token",
        refreshToken: "refresh-token",
        tokenExpiresAt: now + 60_000,
        timeoutMs: 20_000,
      } as never);
    const syncGmailSpy = vi
      .spyOn(service as Any, "syncGmail")
      .mockRejectedValue(new TypeError("fetch failed"));

    try {
      await expect(service.sync(25, { source: "auto" })).resolves.toMatchObject({
        syncedThreads: 0,
        syncedMessages: 0,
      });
      await expect(service.sync(25, { source: "auto" })).resolves.toMatchObject({
        syncedThreads: 0,
        syncedMessages: 0,
      });

      expect(syncGmailSpy).toHaveBeenCalledTimes(1);
    } finally {
      syncGmailSpy.mockRestore();
      loadSettingsSpy.mockRestore();
    }
  });

  it("pauses repeated autosync after an authorization failure", async () => {
    const availableSpy = vi.spyOn(service, "isAvailable").mockReturnValue(true);
    const statusSpy = vi.spyOn(service, "getSyncStatus").mockResolvedValue({
      accounts: [],
      connected: true,
      lastSyncedAt: null,
      statusLabel: "No accounts synced",
      unreadCount: 0,
      needsReplyCount: 0,
      classificationPendingCount: 0,
    } as never);
    const syncSpy = vi
      .spyOn(service, "sync")
      .mockRejectedValue(new Error("Microsoft email OAuth failed: AADSTS70000"));

    try {
      await (service as Any).runAutoSyncIfDue();
      (service as Any).lastAutoSyncAttemptAt = 0;
      await (service as Any).runAutoSyncIfDue();

      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect((service as Any).mailboxAuthSyncBackoffUntil).toBeGreaterThan(Date.now());
      expect(statusSpy).toHaveBeenCalledTimes(1);
      expect(availableSpy).toHaveBeenCalledTimes(2);
    } finally {
      syncSpy.mockRestore();
      statusSpy.mockRestore();
      availableSpy.mockRestore();
    }
  });

  it("creates a Mission Control issue from a mailbox thread and deduplicates active handoffs", async () => {
    const company = await core.getDefaultCompany();
    const operator =
      agentRoleRepo
        .findByCompanyId(company.id, false)
        .find((role) => /customer ops|founder office|growth|planner/i.test(role.displayName)) ||
      agentRoleRepo.findByCompanyId(company.id, false)[0] ||
      agentRoleRepo.create({
        name: `mailbox-operator-${company.id.slice(0, 8)}`,
        displayName: "Customer Ops Operator",
        companyId: company.id,
        capabilities: ["communicate", "manage"],
      });

    expect(operator).toBeTruthy();

    const preview = await service.previewMissionControlHandoff("gmail-thread:alpha");
    expect(preview?.threadId).toBe("gmail-thread:alpha");
    expect(preview?.companyCandidates.length).toBeGreaterThan(0);
    expect(preview?.operatorRecommendations.length).toBeGreaterThan(0);

    const first = await service.createMissionControlHandoff({
      threadId: "gmail-thread:alpha",
      companyId: company.id,
      operatorRoleId: operator!.id,
      issueTitle: preview?.issueTitle || "Inbox handoff",
      issueSummary: preview?.issueSummary,
    });

    expect(first.issueId).toBeTruthy();
    expect(first.companyId).toBe(company.id);
    expect(first.operatorRoleId).toBe(operator!.id);
    expect(first.issueStatus).toBe("open");

    const createdIssue = await core.getIssue(first.issueId);
    expect(createdIssue?.metadata?.source).toBe("mailbox_handoff");
    expect(createdIssue?.assigneeAgentRoleId).toBe(operator!.id);
    expect(createdIssue?.metadata?.plannerManaged).toBe(false);
    expect(createdIssue?.metadata?.outputContract).toBeTruthy();

    const second = await service.createMissionControlHandoff({
      threadId: "gmail-thread:alpha",
      companyId: company.id,
      operatorRoleId: operator!.id,
      issueTitle: preview?.issueTitle || "Inbox handoff",
      issueSummary: preview?.issueSummary,
    });

    expect(second.id).toBe(first.id);

    const handoffs = await service.listMissionControlHandoffs("gmail-thread:alpha");
    expect(handoffs).toHaveLength(1);
  });

  it("keeps Slack name-only matches as suggestions and merges WhatsApp exact phone matches into the timeline", async () => {
    db.prepare(
      `INSERT INTO mailbox_contacts
        (id, account_id, email, name, company, role, crm_links_json, learned_facts_json, response_tendency, last_interaction_at, open_commitments, updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail:test@example.com",
      "alex@acme.com",
      "Alex",
      "Acme",
      "Ops",
      JSON.stringify([]),
      JSON.stringify(["Phone: +351 912 345 678"]),
      "Usually replies within 3.5 hours",
      now,
      0,
      now,
      now,
    );

    const slackChannelId = randomUUID();
    const whatsappChannelId = randomUUID();
    const slackUserDbId = randomUUID();
    const whatsappUserDbId = randomUUID();

    db.prepare(
      `INSERT INTO channels
        (id, type, name, enabled, config, security_config, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      slackChannelId,
      "slack",
      "Slack",
      1,
      JSON.stringify({}),
      JSON.stringify({ mode: "pairing" }),
      "connected",
      now,
      now,
    );
    db.prepare(
      `INSERT INTO channels
        (id, type, name, enabled, config, security_config, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      whatsappChannelId,
      "whatsapp",
      "WhatsApp",
      1,
      JSON.stringify({}),
      JSON.stringify({ mode: "pairing" }),
      "connected",
      now,
      now,
    );

    db.prepare(
      `INSERT INTO channel_users
        (id, channel_id, channel_user_id, display_name, username, allowed, pairing_attempts, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(slackUserDbId, slackChannelId, "U123", "Alex", "alex", 1, 0, now, now);
    db.prepare(
      `INSERT INTO channel_users
        (id, channel_id, channel_user_id, display_name, username, allowed, pairing_attempts, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(whatsappUserDbId, whatsappChannelId, "351912345678", "Alex", null, 1, 0, now, now);

    db.prepare(
      `INSERT INTO channel_messages
        (id, channel_id, session_id, channel_message_id, chat_id, user_id, direction, content, attachments, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      slackChannelId,
      null,
      "slack-1",
      "D123",
      slackUserDbId,
      "incoming",
      "Can you share the revised launch plan in Slack too?",
      null,
      now - 55 * 60 * 1000,
    );
    db.prepare(
      `INSERT INTO channel_messages
        (id, channel_id, session_id, channel_message_id, chat_id, user_id, direction, content, attachments, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      slackChannelId,
      null,
      "slack-2",
      "D123",
      null,
      "outgoing",
      "I will send it shortly.",
      null,
      now - 45 * 60 * 1000,
    );
    db.prepare(
      `INSERT INTO channel_messages
        (id, channel_id, session_id, channel_message_id, chat_id, user_id, direction, content, attachments, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      whatsappChannelId,
      null,
      "wa-1",
      "351912345678",
      whatsappUserDbId,
      "incoming",
      "Ping me here if you need anything before the review.",
      null,
      now - 30 * 60 * 1000,
    );
    db.prepare(
      `INSERT INTO channel_messages
        (id, channel_id, session_id, channel_message_id, chat_id, user_id, direction, content, attachments, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      whatsappChannelId,
      null,
      "wa-2",
      "351912345678",
      null,
      "outgoing",
      "Will do. I will send the final version tonight.",
      null,
      now - 20 * 60 * 1000,
    );

    const resolution = await service.resolveContactIdentity("gmail-thread:alpha");
    expect(resolution?.identity?.id).toBeTruthy();
    expect(
      resolution?.candidates.some(
        (candidate) => candidate.channelType === "slack" && candidate.status === "suggested",
      ),
    ).toBe(true);

    const research = await service.researchContact("gmail-thread:alpha");
    expect(research?.linkedChannels?.some((channel) => channel.channelType === "whatsapp")).toBe(
      true,
    );
    expect(research?.linkedChannels?.some((channel) => channel.channelType === "slack")).toBe(
      false,
    );
    expect(research?.unifiedTimeline?.some((event) => event.source === "whatsapp")).toBe(true);

    const slackCandidate = resolution?.candidates.find(
      (candidate) => candidate.channelType === "slack",
    );
    expect(slackCandidate).toBeTruthy();
    await service.confirmIdentityLink(slackCandidate!.id);

    const timeline = await service.getRelationshipTimeline({
      contactIdentityId: resolution?.identity?.id,
      limit: 20,
    });
    expect(timeline.some((event) => event.source === "slack")).toBe(true);

    const identity = await service.getContactIdentity(resolution?.identity?.id || "");
    const slackHandle = identity?.handles.find((handle) => handle.channelType === "slack");
    expect(slackHandle).toBeTruthy();
    expect(await service.unlinkIdentityHandle(slackHandle!.id)).toBe(true);

    const signalChannelId = randomUUID();
    const signalUserDbId = randomUUID();
    db.prepare(
      `INSERT INTO channels
        (id, type, name, enabled, config, security_config, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      signalChannelId,
      "signal",
      "Signal",
      1,
      JSON.stringify({}),
      JSON.stringify({ mode: "pairing" }),
      "connected",
      now,
      now,
    );
    db.prepare(
      `INSERT INTO channel_users
        (id, channel_id, channel_user_id, display_name, username, allowed, pairing_attempts, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(signalUserDbId, signalChannelId, "signal:+351912345678", "Alex", null, 1, 0, now, now);
    db.prepare(
      `INSERT INTO channel_sessions
        (id, channel_id, chat_id, user_id, workspace_id, state, context, created_at, last_activity_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      signalChannelId,
      "signal-chat-1",
      signalUserDbId,
      identity?.workspaceId || null,
      "idle",
      null,
      now,
      now,
    );
    const linkedSignalHandle = await service.linkIdentityHandle({
      workspaceId: identity?.workspaceId || "workspace-a",
      contactIdentityId: resolution?.identity?.id || "",
      handleType: "signal_e164",
      normalizedValue: "+351912345678",
      displayValue: "Alex Signal",
      source: "manual",
      channelId: signalChannelId,
      channelType: "signal",
      channelUserId: "signal:+351912345678",
    });
    expect(linkedSignalHandle).toBeTruthy();

    const replyTargets = await service.getReplyTargets("gmail-thread:alpha");
    expect(replyTargets.some((target) => target.channelType === "signal")).toBe(true);
    expect(replyTargets.find((target) => target.channelType === "signal")?.chatId).toBe(
      "signal-chat-1",
    );

    const afterUnlink = await service.getRelationshipTimeline({
      contactIdentityId: resolution?.identity?.id,
      limit: 20,
    });
    expect(afterUnlink.some((event) => event.source === "slack")).toBe(false);
  });

  it("drops unknown thread ids when creating a saved view", async () => {
    const workspaceId = "workspace-saved-view-ids";
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      workspaceId,
      "Main",
      "/tmp/ws-saved-view-ids",
      now,
      now,
      JSON.stringify({ read: true, write: true, delete: false, network: true, shell: false }),
    );

    const view = await service.createMailboxSavedView({
      name: "Bucket",
      instructions: "Test bucket",
      seedThreadId: "gmail-thread:alpha",
      threadIds: ["gmail-thread:alpha", "definitely-not-a-real-thread-id"],
    });

    const rows = db
      .prepare(
        `SELECT thread_id FROM mailbox_saved_view_threads WHERE view_id = ? ORDER BY thread_id`,
      )
      .all(view.id) as { thread_id: string }[];
    expect(rows.map((r) => r.thread_id)).toEqual(["gmail-thread:alpha"]);
  });

  it("keeps saved view thread membership scoped to the seed thread account", async () => {
    const workspaceId = "workspace-saved-view-account-scope";
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      workspaceId,
      "Main",
      "/tmp/ws-saved-view-account-scope",
      now,
      now,
      JSON.stringify({ read: true, write: true, delete: false, network: true, shell: false }),
    );

    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail:other@example.com",
      "gmail",
      "other@example.com",
      "Other User",
      "connected",
      JSON.stringify(["threads"]),
      null,
      now,
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gmail-thread:other",
      "gmail:other@example.com",
      "other",
      "gmail",
      "Other account thread",
      "Thread from another mailbox account.",
      JSON.stringify([{ email: "other@example.com", name: "Other" }]),
      JSON.stringify([]),
      "other",
      10,
      10,
      0,
      0,
      0,
      0,
      0,
      1,
      now - 1000,
      now,
      JSON.stringify({}),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      "gmail-thread:other",
      "m-other",
      "incoming",
      "Other",
      "other@example.com",
      JSON.stringify([{ email: "test@example.com", name: "Test User" }]),
      JSON.stringify([]),
      JSON.stringify([]),
      "Other account thread",
      "Thread from another mailbox account.",
      "This message belongs to a different mailbox account.",
      now - 1000,
      0,
      JSON.stringify({}),
      now,
      now,
    );

    const view = await service.createMailboxSavedView({
      name: "Bucket",
      instructions: "Test bucket",
      seedThreadId: "gmail-thread:alpha",
      threadIds: ["gmail-thread:alpha", "gmail-thread:other"],
    });

    const rows = db
      .prepare(
        `SELECT thread_id FROM mailbox_saved_view_threads WHERE view_id = ? ORDER BY thread_id`,
      )
      .all(view.id) as { thread_id: string }[];
    expect(rows.map((r) => r.thread_id)).toEqual(["gmail-thread:alpha"]);
  });

  it("rejects saved views when no valid threads remain after validation", async () => {
    const workspaceId = "workspace-saved-view-empty";
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      workspaceId,
      "Main",
      "/tmp/ws-saved-view-empty",
      now,
      now,
      JSON.stringify({ read: true, write: true, delete: false, network: true, shell: false }),
    );

    await expect(
      service.createMailboxSavedView({
        name: "Bucket",
        instructions: "Test bucket",
        threadIds: ["not-a-real-thread"],
      }),
    ).rejects.toThrow("Saved views need at least one valid thread");
  });

  it("hides threads from the main inbox when a saved view opts out, unless also linked to a show-in-inbox view", async () => {
    const workspaceId = (await core.getDefaultCompany()).defaultWorkspaceId!;

    const viewHide = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_saved_views (id, workspace_id, name, instructions, seed_thread_id, show_in_inbox, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(viewHide, workspaceId, "Hidden bucket", "x", "gmail-thread:alpha", now, now);
    db.prepare(
      `INSERT INTO mailbox_saved_view_threads (view_id, thread_id, score) VALUES (?, ?, 1)`,
    ).run(viewHide, "gmail-thread:alpha");

    const inboxHidden = await service.listThreads({ mailboxView: "inbox" });
    expect(inboxHidden.map((t) => t.id)).not.toContain("gmail-thread:alpha");

    const viewShow = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_saved_views (id, workspace_id, name, instructions, seed_thread_id, show_in_inbox, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(viewShow, workspaceId, "Visible bucket", "y", null, now, now);
    db.prepare(
      `INSERT INTO mailbox_saved_view_threads (view_id, thread_id, score) VALUES (?, ?, 1)`,
    ).run(viewShow, "gmail-thread:alpha");

    const inboxShown = await service.listThreads({ mailboxView: "inbox" });
    expect(inboxShown.map((t) => t.id)).toContain("gmail-thread:alpha");
  });

  it("keeps inbox counts aligned with hide-only saved view filtering", async () => {
    const workspaceId = (await core.getDefaultCompany()).defaultWorkspaceId!;

    const hiddenViewId = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_saved_views (id, workspace_id, name, instructions, seed_thread_id, show_in_inbox, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(hiddenViewId, workspaceId, "Hidden bucket", "x", "gmail-thread:alpha", now, now);
    db.prepare(
      `INSERT INTO mailbox_saved_view_threads (view_id, thread_id, score) VALUES (?, ?, 1)`,
    ).run(hiddenViewId, "gmail-thread:alpha");

    const syncHidden = await service.getSyncStatus();
    const digestHidden = await service.getMailboxDigest(workspaceId);
    expect(syncHidden.threadCount).toBe(0);
    expect(syncHidden.unreadCount).toBe(0);
    expect(digestHidden.threadCount).toBe(0);
    expect(digestHidden.unreadCount).toBe(0);

    const visibleViewId = randomUUID();
    db.prepare(
      `INSERT INTO mailbox_saved_views (id, workspace_id, name, instructions, seed_thread_id, show_in_inbox, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(visibleViewId, workspaceId, "Visible bucket", "y", null, now, now);
    db.prepare(
      `INSERT INTO mailbox_saved_view_threads (view_id, thread_id, score) VALUES (?, ?, 1)`,
    ).run(visibleViewId, "gmail-thread:alpha");

    const syncShown = await service.getSyncStatus();
    const digestShown = await service.getMailboxDigest(workspaceId);
    expect(syncShown.threadCount).toBe(1);
    expect(syncShown.unreadCount).toBe(1);
    expect(digestShown.threadCount).toBe(1);
    expect(digestShown.unreadCount).toBe(1);
  });
});
