import { useState } from "react";
import { ChevronRight } from "lucide-react";

const SAMPLE_NOTES =
  "The sample order export now removes duplicate rows. The local check passed, but the staging check is pending. Do not promise a release date.";

export function OfflineExample({
  onUse,
  disabled,
}: {
  onUse?: (text: string) => void;
  disabled: boolean;
}) {
  const [audience, setAudience] = useState<"team" | "customer">("team");
  return (
    <details className="welcome-sample">
      <summary>
        <ChevronRight size={14} aria-hidden /> Try an offline sample
      </summary>
      <div className="welcome-sample-content">
        <p>
          These are sample notes and prepared drafts. Switching the audience stays on this computer.
        </p>
        <p className="welcome-sample-source">
          <strong>Order export</strong> · Duplicate rows fixed · Local check passed · Staging check
          pending
        </p>
        <div className="welcome-sample-choices" role="group" aria-label="Sample audience">
          <button
            type="button"
            aria-pressed={audience === "team"}
            onClick={() => setAudience("team")}
          >
            Team
          </button>
          <button
            type="button"
            aria-pressed={audience === "customer"}
            onClick={() => setAudience("customer")}
          >
            Customer
          </button>
        </div>
        <p aria-live="polite">
          {audience === "team"
            ? "The export now keeps one row per order. The local check passed. Run it on staging before release."
            : "We’ve fixed the duplicate rows in the order export. We’ll confirm when the final check passes and the fix is available."}
        </p>
        {onUse && (
          <button
            type="button"
            className="onboarding-route-link"
            disabled={disabled}
            onClick={() =>
              onUse(
                `Write a two-sentence update for ${audience === "team" ? "my team" : "customers"}. ${SAMPLE_NOTES}`,
              )
            }
          >
            Fill the first task with this example
          </button>
        )}
      </div>
    </details>
  );
}
