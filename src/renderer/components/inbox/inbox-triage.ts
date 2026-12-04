/**
 * The Inbox list's triage tabs, Unread only switch and Filter menu, as plain data and pure
 * functions. The tabs themselves are defined in the main process on existing mailbox state
 * (see `MailboxTriageTab`); this module maps the list's controls onto a thread query.
 */
import type {
  MailboxListThreadsInput,
  MailboxQueuedAction,
  MailboxThreadMailboxView,
  MailboxTriageCounts,
  MailboxTriageTab,
} from "../../../shared/mailbox";

export type InboxCategory =
  | "all"
  | "priority"
  | "calendar"
  | "follow_up"
  | "promotions"
  | "updates";
export type InboxFocus = "needsReply" | "queue" | "commitments" | null;
export type InboxDomain = NonNullable<MailboxListThreadsInput["domainCategory"]>;
export type InboxSort = "recent" | "priority";
export type InboxLayout = "classic" | "today";

/** Filters that narrow the list. They live behind the Filter control and Clear resets them. */
export interface InboxListFilters {
  category: InboxCategory;
  focus: InboxFocus;
  domain: InboxDomain;
}

export const DEFAULT_INBOX_LIST_FILTERS: Readonly<InboxListFilters> = {
  category: "all",
  focus: null,
  domain: "all",
};

export const INBOX_TRIAGE_TAB_OPTIONS: ReadonlyArray<{
  id: MailboxTriageTab;
  label: string;
  description: string;
}> = [
  { id: "primary", label: "Primary", description: "Mail that still needs your attention" },
  {
    id: "later",
    label: "Later",
    description: "Snoozed mail; it comes back to Primary when the snooze ends",
  },
  {
    id: "archived",
    label: "Archived",
    description: "Mail you archived or marked done; a new reply brings it back",
  },
];

export const INBOX_CATEGORY_OPTIONS: ReadonlyArray<{ id: InboxCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "priority", label: "Priority" },
  { id: "calendar", label: "Calendar" },
  { id: "follow_up", label: "Follow-up" },
  { id: "promotions", label: "Promo" },
  { id: "updates", label: "Updates" },
];

export const INBOX_FOCUS_OPTIONS: ReadonlyArray<{
  id: Exclude<InboxFocus, null>;
  label: string;
}> = [
  { id: "needsReply", label: "Needs reply" },
  { id: "queue", label: "Suggested actions" },
  { id: "commitments", label: "Open commitments" },
];

export const INBOX_DOMAIN_OPTIONS: ReadonlyArray<{ id: InboxDomain; label: string }> = [
  { id: "all", label: "Any" },
  { id: "travel", label: "Travel" },
  { id: "packages", label: "Packages" },
  { id: "receipts", label: "Receipts" },
  { id: "bills", label: "Bills" },
  { id: "newsletters", label: "Newsletters" },
  { id: "shopping", label: "Shopping" },
  { id: "work", label: "Work" },
];

/** Triage tabs belong to received mail: Sent has no triage state and All mail shows it all. */
export function triageTabsApply(view: MailboxThreadMailboxView): boolean {
  return view === "inbox";
}

export interface InboxListQueryState extends InboxListFilters {
  query: string;
  mailboxView: MailboxThreadMailboxView;
  /** Undefined for all accounts. */
  accountId?: string;
  triageTab: MailboxTriageTab;
  unreadOnly: boolean;
  sort: InboxSort;
}

export function buildThreadListInput(
  state: InboxListQueryState,
  limit = 40,
): MailboxListThreadsInput {
  return {
    accountId: state.accountId,
    query: state.query,
    category: state.category,
    domainCategory: state.domain,
    mailboxView: state.mailboxView,
    triageTab: triageTabsApply(state.mailboxView) ? state.triageTab : undefined,
    unreadOnly: state.unreadOnly ? true : undefined,
    needsReply: state.focus === "needsReply" ? true : undefined,
    hasSuggestedProposal: state.focus === "queue" ? true : undefined,
    hasOpenCommitment: state.focus === "commitments" ? true : undefined,
    sortBy: state.sort,
    limit,
  };
}

/** Labels of the filters that narrow the list now, in menu order. */
export function activeFilterLabels(filters: InboxListFilters): string[] {
  const labels: string[] = [];
  if (filters.category !== "all") {
    labels.push(
      INBOX_CATEGORY_OPTIONS.find((option) => option.id === filters.category)?.label ||
        filters.category,
    );
  }
  if (filters.focus) {
    labels.push(
      INBOX_FOCUS_OPTIONS.find((option) => option.id === filters.focus)?.label || filters.focus,
    );
  }
  if (filters.domain !== "all") {
    labels.push(
      INBOX_DOMAIN_OPTIONS.find((option) => option.id === filters.domain)?.label || filters.domain,
    );
  }
  return labels;
}

export function activeFilterCount(filters: InboxListFilters): number {
  return activeFilterLabels(filters).length;
}

export function filterButtonTitle(filters: InboxListFilters): string {
  const labels = activeFilterLabels(filters);
  return labels.length ? `Filter: ${labels.join(", ")}` : "Filter, sort and layout";
}

/** Tab counts are capped for display so the tab row keeps its width. */
export function formatTriageCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  return count > 999 ? "999+" : String(Math.floor(count));
}

/** The snooze that keeps this thread in Later now, if any; undoing it brings it back. */
export function pendingSnoozeForThread(
  actions: readonly MailboxQueuedAction[],
  threadId: string,
  now: number,
): MailboxQueuedAction | null {
  return (
    actions
      .filter(
        (action) =>
          action.threadId === threadId &&
          action.type === "snooze" &&
          action.status === "queued" &&
          typeof action.nextAttemptAt === "number" &&
          action.nextAttemptAt > now,
      )
      .sort((a, b) => (b.nextAttemptAt || 0) - (a.nextAttemptAt || 0))[0] || null
  );
}

/** Snooze until 9:00 tomorrow, local time. */
export function nextSnoozeTime(now: Date): number {
  const until = new Date(now.getTime());
  until.setDate(until.getDate() + 1);
  until.setHours(9, 0, 0, 0);
  return until.getTime();
}

/** Counts after moving one thread between tabs, shown until the next reload. */
export function moveTriageCount(
  counts: MailboxTriageCounts,
  from: MailboxTriageTab,
  to: MailboxTriageTab,
): MailboxTriageCounts {
  if (from === to) return counts;
  return {
    ...counts,
    [from]: Math.max(0, counts[from] - 1),
    [to]: counts[to] + 1,
  };
}

/** The empty-list message for a tab when nothing else narrows the list. */
export function emptyTriageMessage(tab: MailboxTriageTab): { title: string; text: string } {
  switch (tab) {
    case "later":
      return {
        title: "Nothing snoozed",
        text: "Snooze a message to put it off until tomorrow morning.",
      };
    case "archived":
      return {
        title: "Nothing archived",
        text: "Messages you archive or mark done show up here.",
      };
    default:
      return { title: "You're all caught up", text: "No threads yet. Sync to pull in new mail." };
  }
}
