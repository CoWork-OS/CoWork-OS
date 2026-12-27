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
import type { SupportedLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";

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
  labelKey: CatalogStringKey;
  descriptionKey: CatalogStringKey;
}> = [
  {
    id: "primary",
    labelKey: "inbox.triage.tab.primary",
    descriptionKey: "inbox.triage.tab.primaryDescription",
  },
  {
    id: "later",
    labelKey: "inbox.triage.tab.later",
    descriptionKey: "inbox.triage.tab.laterDescription",
  },
  {
    id: "archived",
    labelKey: "inbox.triage.tab.archived",
    descriptionKey: "inbox.triage.tab.archivedDescription",
  },
];

export const INBOX_CATEGORY_OPTIONS: ReadonlyArray<{
  id: InboxCategory;
  labelKey: CatalogStringKey;
}> = [
  { id: "all", labelKey: "inbox.category.all" },
  { id: "priority", labelKey: "inbox.category.priority" },
  { id: "calendar", labelKey: "inbox.category.calendar" },
  { id: "follow_up", labelKey: "inbox.category.followUp" },
  { id: "promotions", labelKey: "inbox.category.promotions" },
  { id: "updates", labelKey: "inbox.category.updates" },
];

export const INBOX_FOCUS_OPTIONS: ReadonlyArray<{
  id: Exclude<InboxFocus, null>;
  labelKey: CatalogStringKey;
}> = [
  { id: "needsReply", labelKey: "inbox.focus.needsReply" },
  { id: "queue", labelKey: "inbox.focus.queue" },
  { id: "commitments", labelKey: "inbox.focus.commitments" },
];

export const INBOX_DOMAIN_OPTIONS: ReadonlyArray<{
  id: InboxDomain;
  labelKey: CatalogStringKey;
}> = [
  { id: "all", labelKey: "inbox.domain.all" },
  { id: "travel", labelKey: "inbox.domain.travel" },
  { id: "packages", labelKey: "inbox.domain.packages" },
  { id: "receipts", labelKey: "inbox.domain.receipts" },
  { id: "bills", labelKey: "inbox.domain.bills" },
  { id: "newsletters", labelKey: "inbox.domain.newsletters" },
  { id: "shopping", labelKey: "inbox.domain.shopping" },
  { id: "work", labelKey: "inbox.domain.work" },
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

/** Labels of the filters that narrow the list now, in menu order, in the given language. */
export function activeFilterLabels(
  language: SupportedLanguage,
  filters: InboxListFilters,
): string[] {
  const labels: string[] = [];
  if (filters.category !== "all") {
    const option = INBOX_CATEGORY_OPTIONS.find((entry) => entry.id === filters.category);
    labels.push(option ? translate(language, option.labelKey) : filters.category);
  }
  if (filters.focus) {
    const option = INBOX_FOCUS_OPTIONS.find((entry) => entry.id === filters.focus);
    labels.push(option ? translate(language, option.labelKey) : filters.focus);
  }
  if (filters.domain !== "all") {
    const option = INBOX_DOMAIN_OPTIONS.find((entry) => entry.id === filters.domain);
    labels.push(option ? translate(language, option.labelKey) : filters.domain);
  }
  return labels;
}

export function activeFilterCount(filters: InboxListFilters): number {
  return (
    (filters.category !== "all" ? 1 : 0) +
    (filters.focus ? 1 : 0) +
    (filters.domain !== "all" ? 1 : 0)
  );
}

export function filterButtonTitle(language: SupportedLanguage, filters: InboxListFilters): string {
  const labels = activeFilterLabels(language, filters);
  return labels.length
    ? translate(language, "inbox.filter.titleWith", { labels: labels.join(", ") })
    : translate(language, "inbox.filter.titleNone");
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
export function emptyTriageMessage(
  language: SupportedLanguage,
  tab: MailboxTriageTab,
): { title: string; text: string } {
  switch (tab) {
    case "later":
      return {
        title: translate(language, "inbox.empty.laterTitle"),
        text: translate(language, "inbox.empty.laterText"),
      };
    case "archived":
      return {
        title: translate(language, "inbox.empty.archivedTitle"),
        text: translate(language, "inbox.empty.archivedText"),
      };
    default:
      return {
        title: translate(language, "inbox.empty.primaryTitle"),
        text: translate(language, "inbox.empty.primaryText"),
      };
  }
}
