import { useState } from "react";

/** What to know before one of the person's own agents is turned on, below its row. */
export function AgentNotice({
  lines,
  accept,
  disabled,
  onAccept,
  onCancel,
}: {
  lines: readonly string[];
  /** Has to be ticked first. */
  accept?: string;
  disabled?: boolean;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const [accepted, setAccepted] = useState(false);
  return (
    <div className="found-accounts-notice">
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {accept && (
        <label>
          <input
            type="checkbox"
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
          />
          <span>{accept}</span>
        </label>
      )}
      <div className="found-accounts-actions">
        <button
          type="button"
          className="onboarding-route-secondary"
          disabled={(accept !== undefined && !accepted) || disabled}
          onClick={onAccept}
        >
          Turn on
        </button>
        <button type="button" className="onboarding-route-link" onClick={onCancel}>
          Not now
        </button>
      </div>
    </div>
  );
}
