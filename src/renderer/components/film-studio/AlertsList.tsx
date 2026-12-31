/** What needs a look on the machines: the most urgent first, each with the one thing to do. */
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import type { StudioAlert, StudioRental } from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import type { StudioTone } from "./format";
import { alertAction, alertsInOrder, type AlertAction } from "./machine-model";
import { Button, InlineError, RelativeTime } from "./primitives";

const LOOK: Record<StudioAlert["level"], { icon: typeof Info; tone: StudioTone; word: string }> = {
  urgent: { icon: CircleAlert, tone: "error", word: "Urgent" },
  warning: { icon: TriangleAlert, tone: "warning", word: "Warning" },
  info: { icon: Info, tone: "neutral", word: "Note" },
};

const ACTION_LABELS: Record<Exclude<AlertAction["kind"], "keep">, string> = {
  end: "End machine…",
  plan: "Change planned end…",
  render: "Show render",
  check: "Try again",
  address: "New address…",
};

export interface AlertsListProps {
  alerts: readonly StudioAlert[];
  rentals: readonly StudioRental[];
  /** Renders on this page; an alert about another one has no button. */
  jobIds: ReadonlySet<string>;
  actions: StudioActions;
  onEnd: (rentalId: string) => void;
  onPlan: (rentalId: string) => void;
  onShowRender: (jobId: string) => void;
  onAddress: (machineId: string) => void;
}

export function AlertsList({
  alerts,
  rentals,
  jobIds,
  actions,
  onEnd,
  onPlan,
  onShowRender,
  onAddress,
}: AlertsListProps) {
  if (alerts.length === 0) return null;
  return (
    <ul className="fs-list fs-alerts" aria-label="Needs a look">
      {alertsInOrder(alerts).map((alert) => {
        const found = alertAction(alert, rentals);
        const action = found?.kind === "render" && !jobIds.has(found.jobId) ? null : found;
        const { icon: Icon, tone, word } = LOOK[alert.level];
        const actionKey = `alert-action:${alert.id}`;
        const dismissKey = `alert-dismiss:${alert.id}`;
        const error = actions.errorOf(actionKey) ?? actions.errorOf(dismissKey);
        const act = () => {
          if (!action) return;
          switch (action.kind) {
            case "end":
              return onEnd(action.rentalId);
            case "plan":
              return onPlan(action.rentalId);
            case "render":
              return onShowRender(action.jobId);
            case "address":
              return onAddress(action.machineId);
            case "check":
              return void actions.request(actionKey, "machines.check", {
                machineId: action.machineId,
              });
            case "keep":
              return void actions.request(actionKey, "rentals.update", {
                rentalId: action.rentalId,
                endWhenDone: false,
              });
          }
        };
        return (
          <li key={alert.id}>
            <div className="fs-alert" data-tone={tone}>
              <Icon size={16} aria-hidden="true" />
              <div className="fs-alert-text">
                <p>
                  <span className="fs-visually-hidden">{word}: </span>
                  <strong>{alert.title}</strong>
                </p>
                <p className="fs-quiet">{alert.detail}</p>
              </div>
              <span className="fs-quiet fs-alert-time">
                {/* The countdown carries the time at which it ends, which is still to come. */}
                {action?.kind !== "keep" && <RelativeTime at={alert.at} />}
              </span>
              <span className="fs-alert-actions">
                {action && (
                  <Button size="sm" pending={actions.isPending(actionKey)} onClick={act}>
                    {action.kind === "keep" ? "Keep the machine" : ACTION_LABELS[action.kind]}
                  </Button>
                )}
                {/* Hiding a countdown would let the machine end unseen. */}
                {action?.kind !== "keep" && (
                  <Button
                    size="sm"
                    variant="plain"
                    aria-label={`Dismiss: ${alert.title}`}
                    pending={actions.isPending(dismissKey)}
                    onClick={() =>
                      void actions.request(dismissKey, "machines.dismissAlert", {
                        alertId: alert.id,
                      })
                    }
                  >
                    Dismiss
                  </Button>
                )}
              </span>
            </div>
            {error && <InlineError>{error}</InlineError>}
          </li>
        );
      })}
    </ul>
  );
}
