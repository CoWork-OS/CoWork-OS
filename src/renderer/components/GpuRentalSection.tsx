import { useState } from "react";
import { rentalDuration, rentalUsd } from "../../shared/approval-rental-card";
import {
  STUDIO_CLOUD_LABELS,
  type StudioRental,
  type StudioRentalStartup,
} from "../../shared/studio";
import { isOpenRental } from "../hooks/use-task-rentals";
import { studioRequest } from "../state/film-studio-store";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { RightPanelSectionHeader } from "./RightPanelSectionHeader";
import "./gpu-jobs-section.css";

const STATE_LABELS: Record<StudioRental["state"], string> = {
  requested: "Ordering",
  unknown: "Looking for it",
  starting: "Starting",
  ready: "Running",
  stopped: "Stopped",
  ending: "Ending, not confirmed yet",
  ended: "Ended",
  failed: "Not started",
};

const STARTUP_LABELS: Record<StudioRentalStartup, string> = {
  address: "Waiting for an address",
  booting: "Booting",
  connecting: "Connecting",
};

const clock = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** What happens to the machine next, or what it cost in the end. */
export function rentalOutlook({ state, task, costUsd, error }: StudioRental, now: number): string {
  if (state === "failed") return error ?? "Nothing was rented.";
  if (!task) return "";
  if (state === "ended")
    return `Final cost ${rentalUsd(costUsd)} without tax; the estimate was ${rentalUsd(task.estimateUsd)}.`;
  if (state === "ending") return "CoWork OS keeps asking until the provider confirms it.";
  if (task.endingAt !== undefined)
    return `The session is over and nothing is left to save. Ends at ${clock(task.endingAt)}.`;
  const minutes = (task.stopsAt - now) / 60_000;
  const stop = `The budget ends it in ${rentalDuration(minutes)}, at ${clock(task.stopsAt)}.`;
  return task.kept ? `Kept after the session: ${task.kept} ${stop}` : stop;
}

/** The GPU machines this session rented: state, cost so far, and the budget that ends them. */
export function GpuRentalSection({
  rentals,
  expanded,
  toggleSection,
}: {
  rentals: readonly StudioRental[];
  expanded: boolean;
  toggleSection: () => void;
}) {
  const [keeping, setKeeping] = useState<{ id: string; error?: string }>();
  if (rentals.length === 0) return null;
  const now = Date.now();
  const open = rentals.filter(isOpenRental);

  const keep = async (id: string) => {
    setKeeping({ id });
    try {
      await studioRequest("machines.dismissAlert", { alertId: `rental:${id}:done` });
      setKeeping(undefined);
    } catch (error) {
      setKeeping({ id, error: ipcErrorMessage(error) || "That did not work." });
    }
  };

  return (
    <div className="right-panel-section cli-section gpu-rental-section">
      <RightPanelSectionHeader title="Rented GPU" expanded={expanded} onToggle={toggleSection}>
        <span className="cli-section-meta">
          {open.length > 0 ? `${open.length} open` : "Ended"}
        </span>
      </RightPanelSectionHeader>
      {expanded && (
        <div className="cli-section-content">
          <ul className="gpu-jobs-list">
            {rentals.map((rental) => {
              const { id, name, state, task } = rental;
              const isOpen = isOpenRental(rental);
              const urgent =
                isOpen && task !== undefined && (now >= task.warnsAt || task.kept !== undefined);
              const asked = keeping?.id === id ? keeping : undefined;
              return (
                <li
                  key={id}
                  className="gpu-job"
                  data-tone={state === "failed" ? "failed" : isOpen ? "running" : "finished"}
                >
                  <div className="gpu-job-head">
                    <span className="gpu-job-dot" aria-hidden="true" />
                    <span className="gpu-job-name" title={name}>
                      {name}
                    </span>
                    {state !== "failed" && (
                      <span className="gpu-job-time">
                        {rentalUsd(rental.costUsd)}
                        {isOpen && ` of ${rentalUsd(rental.capUsd)}`}
                      </span>
                    )}
                  </div>
                  <div className="gpu-job-detail">
                    {rental.startup ? STARTUP_LABELS[rental.startup] : STATE_LABELS[state]} ·{" "}
                    {rental.title} at {STUDIO_CLOUD_LABELS[rental.cloud]}
                  </div>
                  <div className="gpu-job-detail" data-urgent={urgent ? "true" : undefined}>
                    {rentalOutlook(rental, now)}
                  </div>
                  {isOpen && state !== "ending" && task?.endingAt !== undefined && (
                    <div className="gpu-job-confirm">
                      {asked?.error && <span role="alert">{asked.error}</span>}
                      <button
                        type="button"
                        className="button-small button-secondary"
                        disabled={asked !== undefined && !asked.error}
                        onClick={() => void keep(id)}
                      >
                        Keep the machine
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {open.length > 0 && (
            <p className="gpu-jobs-note">You can end it at any time in Studio &gt; Machines.</p>
          )}
        </div>
      )}
    </div>
  );
}
