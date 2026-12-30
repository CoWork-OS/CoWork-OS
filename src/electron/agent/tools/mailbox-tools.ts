import { dispatchExternal } from "../runtime/external-action";
import type Database from "better-sqlite3";
import { Workspace } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import {
  MailboxService,
  type MailboxCalendarEvent,
  type MailboxDraftEmail,
  type MailboxInboxChange,
} from "../../mailbox/MailboxService";
import { recordUntrustedContentRead } from "../security/untrusted-content-source";
import { approvalActionCardFromDetails } from "../../../shared/approval-action-card";
import type {
  MailboxApplyActionInput,
  MailboxComposeDraftInput,
  MailboxComposeMode,
  MailboxProvider,
  MailboxRecipientInput,
} from "../../../shared/mailbox";

type MailboxAction =
  | "sync"
  | "list_threads"
  | "get_thread"
  | "summarize_thread"
  | "generate_draft"
  | "extract_commitments"
  | "propose_cleanup"
  | "propose_followups"
  | "schedule_reply"
  | "research_contact"
  | "apply_action"
  | "review_bulk_action"
  | "create_compose_frame";

interface MailboxActionInput {
  action: MailboxAction;
  account_id?: string;
  thread_id?: string;
  mode?: MailboxComposeMode;
  query?: string;
  category?: string;
  needs_reply?: boolean;
  cleanup_candidate?: boolean;
  limit?: number;
  tone?: "concise" | "warm" | "direct" | "executive";
  include_availability?: boolean;
  proposal_id?: string;
  draft_id?: string;
  type?:
    | "cleanup"
    | "follow_up"
    | "archive"
    | "trash"
    | "mark_read"
    | "label"
    | "send_draft"
    | "discard_draft"
    | "schedule_event"
    | "dismiss_proposal";
  label?: string;
  to?: MailboxRecipientInput[] | string[];
  cc?: MailboxRecipientInput[] | string[];
  bcc?: MailboxRecipientInput[] | string[];
  subject?: string;
  body_text?: string;
  body_html?: string;
}

/** The inbox changes that need approval, each with the title of its card. */
const INBOX_CHANGE_TITLES = new Map<string, string>([
  ["archive", "Archive an email thread"],
  ["trash", "Move an email thread to the trash"],
  ["mark_read", "Mark an email thread as read"],
  ["label", "Add a label to an email thread"],
  ["discard_draft", "Discard an email draft"],
]);

/** Titles for adding a label that Gmail answers by moving the thread. */
const LABEL_MOVE_TITLES = {
  trash: "Move an email thread to the trash",
  spam: "Move an email thread to spam",
} as const;

const MAX_SHOWN_CHARACTERS = 160;
/** Characters that draw nothing. They can hide text or change the order it is read in. */
const UNSEEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** Text that someone else may have written, as one short line. */
function shownLine(value: string): string {
  const characters = Array.from(
    value.replace(/\s/g, " ").replace(UNSEEN_CHARACTERS, "").replace(/ +/g, " ").trim(),
  );
  return characters.length > MAX_SHOWN_CHARACTERS
    ? `${characters.slice(0, MAX_SHOWN_CHARACTERS - 1).join("")}…`
    : characters.join("");
}

/**
 * What the change is about, in a box of its own on the card. The sender wrote the subject, so it
 * never becomes part of the title, where it could read as the app's words.
 */
function inboxChangePreview(change: MailboxInboxChange): { label: string; text: string } {
  const subject = shownLine(change.subject) || "(no subject)";
  if (change.draftId) return { label: "Draft", text: subject };
  if (change.labelName === undefined) return { label: "Email thread", text: subject };
  return {
    label: "Label and email thread",
    text: `Label: ${shownLine(change.labelName)}\nThread: ${subject}`,
  };
}

function normalizeComposeMode(mode: MailboxActionInput["mode"]): MailboxComposeMode {
  return mode === "reply" || mode === "reply_all" || mode === "forward" ? mode : "new";
}

function normalizeRecipientInput(value: unknown): MailboxRecipientInput[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const recipients = value
    .map((item) => {
      if (typeof item === "string") {
        const email = item.trim();
        return email ? { email } : null;
      }
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const email = typeof record.email === "string" ? record.email.trim() : "";
        if (!email) return null;
        const name = typeof record.name === "string" ? record.name.trim() : "";
        return { ...(name ? { name } : {}), email };
      }
      return null;
    })
    .filter((recipient): recipient is MailboxRecipientInput => recipient !== null);
  return recipients.length > 0 ? recipients : undefined;
}

function providerForAccount(
  accountId: string,
  accounts: Array<{ id: string; provider: MailboxProvider }>,
): MailboxProvider {
  return accounts.find((account) => account.id === accountId)?.provider || "gmail";
}

/** Actions whose result carries message text (subjects, bodies, summaries) to the model. */
const MAILBOX_CONTENT_ACTIONS = new Set<string>([
  "list_threads",
  "get_thread",
  "summarize_thread",
  "generate_draft",
  "extract_commitments",
  "propose_cleanup",
  "propose_followups",
  "schedule_reply",
  "research_contact",
  "review_bulk_action",
]);

/** What the approval shows. The email card and the approval dialog read it. */
function reviewedDraftEffect(email: MailboxDraftEmail): Record<string, unknown> {
  return {
    version: 1,
    provider: "mailbox",
    operation: "send_draft",
    message: {
      to: email.to,
      subject: email.subject,
      body: email.body,
      notes: email.replyAll
        ? ["AgentMail replies to everyone on the last message and picks the final recipients."]
        : [],
    },
  };
}

/** The same shape as a `calendar_action` review, so the calendar card and dialog draw it. */
function reviewedEventEffect(scheduled: MailboxCalendarEvent): Record<string, unknown> {
  return {
    version: 1,
    provider: "google_calendar",
    operation: "create_event",
    calendarId: scheduled.calendarId,
    event: scheduled.event,
  };
}

export class MailboxTools {
  private mailboxService: MailboxService;

  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
    db: Database.Database,
  ) {
    this.mailboxService = new MailboxService(db);
  }

  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  isAvailable(): boolean {
    return this.mailboxService.isAvailable();
  }

  /** Asks about the exact email, then sends that email or nothing. */
  private async sendDraft(input: MailboxActionInput): Promise<Any> {
    const email = await this.mailboxService.previewDraftSend({
      proposalId: input.proposal_id,
      threadId: input.thread_id,
      draftId: input.draft_id,
    });
    const approved = await this.daemon.requestApproval(
      this.taskId,
      "external_service",
      "Send an inbox draft",
      {
        thread_id: email.threadId,
        proposal_id: input.proposal_id,
        draft_id: email.draftId,
        action_type: input.type,
        reviewedEffect: reviewedDraftEffect(email),
      },
    );
    if (!approved) throw new Error("User denied mailbox action");
    return dispatchExternal(() =>
      this.mailboxService.applyAction(
        {
          proposalId: input.proposal_id,
          threadId: email.threadId,
          type: "send_draft",
          draftId: email.draftId,
        },
        email,
      ),
    );
  }

  /** Asks about the exact calendar event, then creates that event or nothing. */
  private async scheduleEvent(input: MailboxActionInput): Promise<Any> {
    const scheduled = await this.mailboxService.previewScheduleEvent({
      proposalId: input.proposal_id,
      threadId: input.thread_id,
    });
    const details = {
      thread_id: scheduled.threadId,
      proposal_id: input.proposal_id,
      action_type: input.type,
      reviewedEffect: reviewedEventEffect(scheduled),
    };
    // The sender wrote the title. One that leaves no card to show is not asked about.
    if (!approvalActionCardFromDetails(details)) {
      throw new Error("The calendar event has no readable title to show for approval");
    }
    const approved = await this.daemon.requestApproval(
      this.taskId,
      "external_service",
      "Create a calendar event for an email thread",
      details,
    );
    if (!approved) throw new Error("User denied mailbox action");
    return dispatchExternal(() =>
      this.mailboxService.applyAction(
        {
          proposalId: input.proposal_id,
          threadId: scheduled.threadId,
          type: "schedule_event",
        },
        scheduled,
      ),
    );
  }

  /** Asks about the exact thread or draft, then changes that one or nothing. */
  private async changeInbox(input: MailboxActionInput, title: string): Promise<Any> {
    const type = input.type as MailboxApplyActionInput["type"];
    const change = await this.mailboxService.previewInboxChange({
      proposalId: input.proposal_id,
      threadId: input.thread_id,
      type,
      label: input.label,
      draftId: input.draft_id,
    });
    const cardTitle = change.movesTo ? LABEL_MOVE_TITLES[change.movesTo] : title;
    const approved = await this.daemon.requestApproval(this.taskId, "external_service", cardTitle, {
      thread_id: change.threadId,
      proposal_id: input.proposal_id,
      draft_id: change.draftId,
      action_type: input.type,
      label: input.label,
      approvalPreview: inboxChangePreview(change),
    });
    if (!approved) throw new Error("User denied mailbox action");
    return dispatchExternal(() =>
      this.mailboxService.applyAction({
        proposalId: input.proposal_id,
        threadId: change.threadId,
        type,
        label: input.label,
        draftId: change.draftId,
      }),
    );
  }

  async executeAction(input: MailboxActionInput): Promise<Any> {
    const action = input.action;
    if (!action) throw new Error('Missing required "action" parameter');

    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "mailbox_action",
      action,
      thread_id: input.thread_id,
    });

    let data: Any;
    switch (action) {
      case "sync":
        data = await this.mailboxService.sync(input.limit);
        break;
      case "list_threads": {
        const filters = {
          query: input.query,
          category: (input.category as Any) || "all",
          needsReply: input.needs_reply,
          cleanupCandidate: input.cleanup_candidate,
          limit: input.limit,
        };
        data =
          input.account_id !== undefined
            ? await this.mailboxService.listThreadsForAccount(input.account_id, filters)
            : await this.mailboxService.listThreads(filters);
        break;
      }
      case "get_thread":
        if (!input.thread_id) throw new Error("Missing thread_id for get_thread");
        data =
          input.account_id !== undefined
            ? await this.mailboxService.getThreadForAccount(input.thread_id, input.account_id)
            : await this.mailboxService.getThread(input.thread_id);
        break;
      case "summarize_thread":
        if (!input.thread_id) throw new Error("Missing thread_id for summarize_thread");
        data = await this.mailboxService.summarizeThread(input.thread_id);
        break;
      case "generate_draft":
        if (!input.thread_id) throw new Error("Missing thread_id for generate_draft");
        data = await this.mailboxService.generateDraft(input.thread_id, {
          tone: input.tone,
          includeAvailability: input.include_availability,
        });
        break;
      case "extract_commitments":
        if (!input.thread_id) throw new Error("Missing thread_id for extract_commitments");
        data = await this.mailboxService.extractCommitments(input.thread_id);
        break;
      case "propose_cleanup":
        data = await this.mailboxService.proposeCleanup(input.limit);
        break;
      case "propose_followups":
        data = await this.mailboxService.proposeFollowups(input.limit);
        break;
      case "schedule_reply":
        if (!input.thread_id) throw new Error("Missing thread_id for schedule_reply");
        data = await this.mailboxService.scheduleReply(input.thread_id);
        break;
      case "research_contact":
        if (!input.thread_id) throw new Error("Missing thread_id for research_contact");
        data = await this.mailboxService.researchContact(input.thread_id);
        break;
      case "review_bulk_action":
        if (input.type !== "cleanup" && input.type !== "follow_up") {
          throw new Error('review_bulk_action requires type "cleanup" or "follow_up"');
        }
        data = await this.mailboxService.reviewBulkAction({
          type: input.type,
          limit: input.limit,
        });
        break;
      case "create_compose_frame": {
        const draftInput: MailboxComposeDraftInput = {
          accountId: input.account_id,
          threadId: input.thread_id,
          mode: normalizeComposeMode(input.mode),
          subject: input.subject,
          bodyText: input.body_text,
          bodyHtml: input.body_html,
          to: normalizeRecipientInput(input.to),
          cc: normalizeRecipientInput(input.cc),
          bcc: normalizeRecipientInput(input.bcc),
        };
        const draft = await dispatchExternal(() =>
          this.mailboxService.createMailboxDraft(draftInput),
        );
        const state = await this.mailboxService.getMailboxClientState();
        const provider = providerForAccount(draft.accountId, state.accounts);
        this.daemon.logEvent(this.taskId, "assistant_message", {
          message: "Here's a draft you can review and send.",
          inlineFrames: [
            {
              kind: "mail_compose",
              draftId: draft.id,
              accountId: draft.accountId,
              provider,
              mode: draft.mode,
              origin: "assistant_generated",
              status: draft.status,
            },
          ],
          source: "mailbox_compose_frame",
        });
        data = { draft };
        break;
      }
      case "apply_action": {
        if (!input.type) throw new Error("Missing type for apply_action");
        if (input.type === "send_draft") {
          data = await this.sendDraft(input);
          break;
        }
        if (input.type === "schedule_event") {
          data = await this.scheduleEvent(input);
          break;
        }
        const changeTitle = INBOX_CHANGE_TITLES.get(input.type);
        if (changeTitle) {
          data = await this.changeInbox(input, changeTitle);
          break;
        }
        data = await dispatchExternal(() =>
          this.mailboxService.applyAction({
            proposalId: input.proposal_id,
            threadId: input.thread_id,
            type: input.type as Any,
            label: input.label,
            draftId: input.draft_id,
          }),
        );
        break;
      }
      default:
        throw new Error(`Unsupported action: ${action}`);
    }

    if (MAILBOX_CONTENT_ACTIONS.has(action)) {
      // Mail text is third-party content: a later agent memory write goes to the inbox.
      recordUntrustedContentRead(
        this.daemon,
        this.taskId,
        "mailbox",
        input.thread_id ? `mailbox://threads/${input.thread_id}` : `mailbox://${action}`,
        "mailbox_action",
      );
    }

    this.daemon.logEvent(this.taskId, "tool_result", {
      tool: "mailbox_action",
      action,
      ok: true,
    });

    return {
      success: true,
      action,
      data,
    };
  }
}
