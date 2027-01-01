import { useEffect, useState, type ReactNode } from "react";
import { CornerDownLeft } from "lucide-react";
import {
  rentalCardAllowLabel,
  rentalCardNotes,
  rentalCardTitle,
  rentalDuration,
  rentalStopAt,
  rentalUsd,
  type ApprovalRentalCard,
} from "../../../shared/approval-rental-card";
import type { RequestUserInputOption } from "../../../shared/types";
import "../AppAccessCard/app-access-card.css";
import "./rental-approval-card.css";

/** `14:38`, with the day when it is not today. */
export function rentalClock(at: number, now: number): string {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  return new Date(at).toLocaleString(undefined, {
    ...(sameDay ? {} : { weekday: "short", month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

function rows(card: ApprovalRentalCard): Array<[label: string, value: string]> {
  return [
    ["Machine", card.machine],
    ["Provider", [card.cloud, card.region].filter(Boolean).join(", ")],
    [
      "Price",
      card.previousHourlyUsd === undefined
        ? `${rentalUsd(card.hourlyUsd)} an hour`
        : `${rentalUsd(card.hourlyUsd)} an hour, up from ${rentalUsd(card.previousHourlyUsd)}`,
    ],
    ...(card.disk ? [["Disk", `${card.disk}, stays afterwards`] as [string, string]] : []),
    ...(card.sshKey ? [["SSH key", card.sshKey] as [string, string]] : []),
  ];
}

interface RentalApprovalCardProps {
  card: ApprovalRentalCard;
  options: { option: RequestUserInputOption; optionIndex: number }[];
  /** Highlighted option; the first one (Deny) is not drawn as chosen until the arrows move. */
  selected: number;
  onChoose: (optionIndex: number) => void;
  /** Back and Send, in place of the options while the person types a reply. */
  replyActions?: ReactNode;
  children?: ReactNode;
}

/**
 * The question before money is spent on a GPU machine: what it probably costs, and apart from
 * that the most it may cost. The buttons answer with the approval's own labels.
 */
export function RentalApprovalCard({
  card,
  options,
  selected,
  onChoose,
  replyActions,
  children,
}: RentalApprovalCardProps) {
  // The budget's clock starts with the yes, so its end moves while the question is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(clock);
  }, []);
  const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const stopsAt = rentalStopAt(card, now);
  const title = rentalCardTitle(card);
  return (
    <>
      <header className="app-access-card-header">
        <div className="app-access-card-title">{title}</div>
        {card.reason && (
          <p className="app-access-card-purpose">The agent's reason: “{card.reason}”</p>
        )}
      </header>
      <div className="app-access-card-body">
        <div className="app-access-card-box">
          <dl className="rental-card-sums">
            {card.estimateUsd !== undefined && card.estimateMinutes !== undefined && (
              <div>
                <dt>Estimate</dt>
                <dd>about {rentalUsd(card.estimateUsd)}</dd>
                <dd>{rentalDuration(card.estimateMinutes)} with start and set-up</dd>
              </div>
            )}
            {card.spentUsd !== undefined && (
              <div>
                <dt>Spent so far</dt>
                <dd>{rentalUsd(card.spentUsd)}</dd>
                {card.previousBudgetUsd !== undefined && (
                  <dd>of {rentalUsd(card.previousBudgetUsd)}</dd>
                )}
              </div>
            )}
            <div>
              <dt>{card.kind === "rent" ? "Budget" : "New budget"}</dt>
              <dd>at most {rentalUsd(card.budgetUsd)}</dd>
              {stopsAt !== undefined && <dd>ends at {rentalClock(stopsAt, now)} at the latest</dd>}
            </div>
          </dl>
          <dl className="rental-card-facts">
            {rows(card).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="app-access-card-terms">
            {rentalCardNotes(card).map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        </div>
        <div className="app-access-card-footer">
          <div className="app-access-card-actions" role="group" aria-label={title}>
            {replyActions ??
              options.map(({ option, optionIndex }, index) => {
                const allows = option.label.trim().toLowerCase().startsWith("allow");
                return (
                  <button
                    key={optionIndex}
                    type="button"
                    data-option-index={optionIndex}
                    data-selected={selected > 0 && selected === optionIndex ? "true" : undefined}
                    className={allows ? "input-request-submit" : "input-request-dismiss"}
                    onClick={() => onChoose(optionIndex)}
                  >
                    {allows ? rentalCardAllowLabel(card) : option.label}
                    {index === 0 && <kbd aria-hidden="true">Esc</kbd>}
                    {allows && (
                      <>
                        <kbd aria-hidden="true">{mac ? "⌘" : "Ctrl"}</kbd>
                        <kbd aria-hidden="true">
                          <CornerDownLeft size={11} strokeWidth={2} />
                        </kbd>
                      </>
                    )}
                  </button>
                );
              })}
          </div>
        </div>
        {children}
      </div>
    </>
  );
}
