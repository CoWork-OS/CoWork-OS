import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import type { ApprovalEmailCard, EmailCardList } from "../../../shared/approval-email-card";
import { QuestionPreview } from "../MainContent/QuestionPreview";

/** How many recipients show before the rest fold behind a button that counts them. */
const FOLDED_ITEMS = 8;

function EmailField({ label, list }: { label: string; list: EmailCardList | undefined }) {
  const [open, setOpen] = useState(false);
  const items = list?.items ?? [];
  // Folding one or two would save less room than the button takes.
  const folds = items.length > FOLDED_ITEMS + 2;
  const shown = folds && !open ? items.slice(0, FOLDED_ITEMS) : items;
  return (
    <div className="approval-email-field">
      <dt>{label}</dt>
      <dd>
        {items.length === 0 && !list?.omitted ? (
          <span className="approval-email-none">{list ? "None" : "Could not be read"}</span>
        ) : (
          <ul>
            {shown.map((item, index) => (
              <li key={`${item}-${index}`}>
                <bdi>{item}</bdi>
              </li>
            ))}
            {folds && (
              <li className="approval-email-more">
                <button
                  type="button"
                  className="input-request-link"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                >
                  {open ? "Show fewer" : `Show ${items.length - shown.length} more`}
                </button>
              </li>
            )}
          </ul>
        )}
        {list && list.omitted > 0 && (
          <p className="approval-email-omitted">
            {`${list.omitted.toLocaleString()} more ${list.omitted === 1 ? "is" : "are"} not shown on this card.`}
          </p>
        )}
      </dd>
    </div>
  );
}

function hasItems(list: EmailCardList | undefined): boolean {
  return Boolean(list && list.items.length + list.omitted > 0);
}

/** An email to approve: who gets it, its subject and its text. The receipt leaves out the text. */
export function ApprovalEmailBody({
  card,
  pending,
}: {
  card: ApprovalEmailCard;
  pending: boolean;
}) {
  return (
    <div className="approval-action-card-body">
      <div
        className="approval-action-card-title"
        data-empty={card.subject ? undefined : "true"}
        aria-label={`Subject: ${card.subject || "none"}`}
      >
        {card.subject || (card.subject === undefined ? "Subject could not be read" : "No subject")}
      </div>
      <dl className="approval-email-fields">
        {hasItems(card.from) && <EmailField label="From" list={card.from} />}
        <EmailField label="To" list={card.to} />
        {hasItems(card.cc) && <EmailField label="Cc" list={card.cc} />}
        {hasItems(card.bcc) && <EmailField label="Bcc" list={card.bcc} />}
        {hasItems(card.replyTo) && <EmailField label="Reply to" list={card.replyTo} />}
        {hasItems(card.attachments) && <EmailField label="Files" list={card.attachments} />}
      </dl>
      {pending && (
        <>
          {card.texts.map((text, index) => (
            <QuestionPreview key={index} preview={text} />
          ))}
          {card.texts.length === 0 && card.notes.length === 0 && (
            <p className="approval-email-none">No message text</p>
          )}
        </>
      )}
      {card.notes.map((note, index) => (
        <p key={index} className="approval-email-note">
          <TriangleAlert size={13} strokeWidth={2} aria-hidden="true" />
          <span>{note}</span>
        </p>
      ))}
    </div>
  );
}
