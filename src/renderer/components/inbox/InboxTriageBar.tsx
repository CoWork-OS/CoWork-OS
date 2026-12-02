import type { MailboxTriageCounts, MailboxTriageTab } from "../../../shared/mailbox";
import { INBOX_TRIAGE_TAB_OPTIONS, formatTriageCount } from "./inbox-triage";

/**
 * Primary / Later / Archived with their counts, and the Unread only switch beside them. The
 * tabs show only for the Inbox (`tab` undefined elsewhere); the switch shows in every view.
 */
export function InboxTriageBar({
  tab,
  counts,
  unreadOnly,
  onSelectTab,
  onToggleUnreadOnly,
}: {
  tab?: MailboxTriageTab;
  counts: MailboxTriageCounts | null;
  unreadOnly: boolean;
  onSelectTab: (tab: MailboxTriageTab) => void;
  onToggleUnreadOnly: (next: boolean) => void;
}) {
  return (
    <div className="ibx-triage">
      {tab ? (
        <div className="ibx-tabs ibx-triage-tabs" role="tablist" aria-label="Triage">
          {INBOX_TRIAGE_TAB_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              className="ibx-tab"
              aria-selected={tab === option.id}
              title={option.description}
              data-triage-tab={option.id}
              onClick={() => onSelectTab(option.id)}
            >
              {option.label}
              {counts && (
                <span className="ibx-tab-count" data-triage-count={option.id}>
                  {formatTriageCount(counts[option.id])}
                </span>
              )}
            </button>
          ))}
        </div>
      ) : (
        <span className="ibx-triage-spacer" />
      )}
      <label className="ibx-switch" title="Show only unread mail">
        <input
          type="checkbox"
          role="switch"
          checked={unreadOnly}
          aria-checked={unreadOnly}
          onChange={(event) => onToggleUnreadOnly(event.target.checked)}
        />
        <span className="ibx-switch-track" aria-hidden />
        <span className="ibx-switch-label">Unread only</span>
      </label>
    </div>
  );
}
