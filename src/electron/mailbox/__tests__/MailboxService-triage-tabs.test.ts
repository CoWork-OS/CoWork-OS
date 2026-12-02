import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The Inbox's Primary / Later / Archived tabs on a real mailbox database: each tab is a
// condition on state the mailbox already keeps, and moving a thread uses the existing
// actions (snooze, mark done, cleanup) and their way back (undo, restore to inbox).

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      const probe = new module.default(":memory:");
      probe.close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

const describeWithSqlite = nativeSqliteAvailable ? describe : describe.skip;

const dependencies = await (async () => {
  if (!nativeSqliteAvailable) return null;
  const importDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-mailbox-triage-import-"));
  const previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
  process.env.COWORK_USER_DATA_DIR = importDir;
  try {
    return await Promise.all([import("../../database/schema"), import("../MailboxService")]);
  } finally {
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(importDir, { recursive: true, force: true });
  }
})();

const ACCOUNT = "gmail:test@example.com";

describeWithSqlite("MailboxService triage tabs", () => {
  let tmpDir: string;
  let previousUserDataDir: string | undefined;
  let manager: import("../../database/schema").DatabaseManager;
  let service: import("../MailboxService").MailboxService;
  let db: ReturnType<import("../../database/schema").DatabaseManager["getDatabase"]>;
  const now = Date.now();

  function addThread(id: string, options: { at?: number; unread?: boolean } = {}) {
    const at = options.at ?? now - 60_000;
    db.prepare(
      `INSERT INTO mailbox_threads
        (id, account_id, provider_thread_id, provider, subject, snippet, participants_json, labels_json, category, priority_score, urgency_score, needs_reply, stale_followup, cleanup_candidate, handled, unread_count, message_count, last_message_at, last_synced_at, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, 'gmail', ?, ?, ?, '[]', 'other', 30, 10, 1, 0, 0, 0, ?, 1, ?, ?, '{}', ?, ?)`,
    ).run(
      id,
      ACCOUNT,
      id,
      `Subject ${id}`,
      `Snippet ${id}`,
      JSON.stringify([{ email: "sender@vendor.example", name: "Sender" }]),
      options.unread ? 1 : 0,
      at,
      now,
      now,
      now,
    );
    db.prepare(
      `INSERT INTO mailbox_messages
        (id, thread_id, provider_message_id, direction, from_name, from_email, to_json, cc_json, bcc_json, subject, snippet, body_text, received_at, is_unread, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, 'incoming', 'Sender', 'sender@vendor.example', '[]', '[]', '[]', ?, ?, ?, ?, ?, '{}', ?, ?)`,
    ).run(
      `${id}:m1`,
      id,
      `${id}:m1`,
      `Subject ${id}`,
      `Snippet ${id}`,
      `Body of ${id}`,
      at,
      options.unread ? 1 : 0,
      now,
      now,
    );
  }

  async function ids(triageTab: "primary" | "later" | "archived", extra = {}) {
    const threads = await service.listThreads({ mailboxView: "inbox", triageTab, ...extra });
    return threads.map((thread) => thread.id).sort();
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-mailbox-triage-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = tmpDir;
    const [{ DatabaseManager }, { MailboxService }] = dependencies!;
    manager = new DatabaseManager();
    db = manager.getDatabase();
    service = new MailboxService(db);
    db.prepare(
      `INSERT INTO workspaces (id, name, path, created_at, last_used_at, permissions)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      "workspace-triage",
      "Triage",
      tmpDir,
      now,
      now,
      JSON.stringify({ read: true, write: true, delete: false, network: false, shell: false }),
    );
    db.prepare(
      `INSERT INTO mailbox_accounts
        (id, provider, address, display_name, status, capabilities_json, sync_cursor, last_synced_at, created_at, updated_at)
       VALUES (?, 'gmail', 'test@example.com', 'Test', 'connected', '[]', NULL, ?, ?, ?)`,
    ).run(ACCOUNT, now, now, now);
    addThread("t-a", { unread: true });
    addThread("t-b");
    addThread("t-c");
  });

  afterEach(() => {
    manager?.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("starts with everything in Primary", async () => {
    expect(await ids("primary")).toEqual(["t-a", "t-b", "t-c"]);
    expect(await ids("later")).toEqual([]);
    expect(await ids("archived")).toEqual([]);
    expect(await service.getTriageCounts()).toEqual({ primary: 3, later: 0, archived: 0 });
  });

  it("snooze moves a thread to Later, and undoing the snooze brings it back", async () => {
    await service.applyAction({
      threadId: "t-a",
      type: "snooze",
      snoozeUntil: now + 24 * 60 * 60 * 1000,
    });
    expect(await ids("primary")).toEqual(["t-b", "t-c"]);
    expect(await ids("later")).toEqual(["t-a"]);
    expect(await service.getTriageCounts()).toEqual({ primary: 2, later: 1, archived: 0 });

    const snooze = (await service.getMailboxClientState()).queuedActions.find(
      (action) => action.type === "snooze" && action.threadId === "t-a",
    );
    expect(snooze?.status).toBe("queued");
    await service.applyAction({ threadId: "t-a", type: "undo", actionId: snooze!.id });
    expect(await ids("later")).toEqual([]);
    expect(await ids("primary")).toEqual(["t-a", "t-b", "t-c"]);
  });

  it("returns a snoozed thread to Primary once the snooze time has passed", async () => {
    await service.applyAction({ threadId: "t-b", type: "snooze", snoozeUntil: now + 60_000 });
    expect(await ids("later")).toEqual(["t-b"]);
    db.prepare(`UPDATE mailbox_queued_actions SET next_attempt_at = ? WHERE thread_id = 't-b'`).run(
      Date.now() - 1,
    );
    expect(await ids("later")).toEqual([]);
    expect(await ids("primary")).toContain("t-b");
  });

  it("mark done moves a thread to Archived, and Move to Primary brings it back", async () => {
    await service.applyAction({ threadId: "t-b", type: "mark_done" });
    expect(await ids("primary")).toEqual(["t-a", "t-c"]);
    expect(await ids("archived")).toEqual(["t-b"]);
    const row = db
      .prepare("SELECT needs_reply, local_inbox_hidden FROM mailbox_threads WHERE id = 't-b'")
      .get() as { needs_reply: number; local_inbox_hidden: number };
    expect(row).toEqual({ needs_reply: 0, local_inbox_hidden: 1 });

    await service.applyAction({ threadId: "t-b", type: "restore_to_inbox" });
    expect(await ids("archived")).toEqual([]);
    expect(await ids("primary")).toEqual(["t-a", "t-b", "t-c"]);
  });

  it("puts locally cleaned-up threads in Archived but leaves trashed ones out", async () => {
    await service.applyAction({ threadId: "t-c", type: "cleanup_local" });
    // As the trash action leaves it: hidden, with the trash recorded after the last message.
    db.prepare("UPDATE mailbox_threads SET local_inbox_hidden = 1 WHERE id = 't-a'").run();
    db.prepare(
      `INSERT INTO mailbox_triage_feedback (id, workspace_id, thread_id, feedback_kind, payload_json, created_at)
       VALUES ('fb-1', 'workspace-triage', 't-a', 'trash', NULL, ?)`,
    ).run(now);
    expect(await ids("archived")).toEqual(["t-c"]);
    expect(await ids("primary")).toEqual(["t-b"]);
    expect(await service.getTriageCounts()).toEqual({ primary: 1, later: 0, archived: 1 });
  });

  it("keeps an archived, snoozed thread in Archived only", async () => {
    await service.applyAction({ threadId: "t-a", type: "snooze", snoozeUntil: now + 3_600_000 });
    await service.applyAction({ threadId: "t-a", type: "mark_done" });
    expect(await ids("later")).toEqual([]);
    expect(await ids("archived")).toEqual(["t-a"]);
  });

  it("combines a tab with Unread only and the account filter", async () => {
    expect(await ids("primary", { unreadOnly: true })).toEqual(["t-a"]);
    expect(await ids("primary", { accountId: "gmail:someone-else@example.com" })).toEqual([]);
    expect(await service.getTriageCounts({ accountId: "gmail:someone-else@example.com" })).toEqual({
      primary: 0,
      later: 0,
      archived: 0,
    });
  });

  it("ignores the tab outside the Inbox view", async () => {
    await service.applyAction({ threadId: "t-b", type: "mark_done" });
    const all = await service.listThreads({ mailboxView: "all", triageTab: "later" });
    expect(all.map((thread) => thread.id).sort()).toEqual(["t-a", "t-b", "t-c"]);
  });

  it("records a task started from a thread as its link back, newest first", async () => {
    expect(await service.listThreadTaskLinks("t-a")).toEqual([]);
    await service.recordThreadTask(
      { id: "t-a", accountId: ACCOUNT, provider: "gmail", subject: "Subject t-a" },
      { id: "task-1", title: "Email: Subject t-a" },
    );
    expect(await service.listThreadTaskLinks("t-a")).toEqual([
      expect.objectContaining({
        threadId: "t-a",
        taskId: "task-1",
        taskTitle: "Email: Subject t-a",
      }),
    ]);
    expect(await service.listThreadTaskLinks("t-b")).toEqual([]);
    // A sensitive email's link is recorded without its subject.
    await service.recordThreadTask(
      { id: "t-b", accountId: ACCOUNT, provider: "gmail", subject: "" },
      { id: "task-2", title: "Email from sender@vendor.example" },
    );
    const event = db
      .prepare(
        "SELECT subject, payload_json FROM mailbox_events WHERE thread_id = 't-b' AND event_type = 'task_created'",
      )
      .get() as { subject: string | null; payload_json: string };
    expect(event.subject).toBeNull();
    expect(JSON.parse(event.payload_json).subject).toBeUndefined();
    const handoff = await service.getThreadForTaskHandoff("t-a");
    expect(handoff?.messages[0]?.body).toBe("Body of t-a");
    expect(handoff?.sensitiveContent.hasSensitiveContent).toBe(false);
  });
});
