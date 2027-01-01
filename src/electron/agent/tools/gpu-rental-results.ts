/** How a rented machine's money and time read in a tool result, the same in every gpu_* tool. */
import type { TaskBudget } from "../../studio/rentals/task-rentals";

const MINUTE_MS = 60_000;
const cents = (usd: number) => Math.round(usd * 100) / 100;

export function rentalBudgetResult(
  { rentalId, costUsd, budgetUsd, stopsAt, warnsAt }: TaskBudget,
  now: number,
): Record<string, unknown> {
  const minutes = Math.max(0, Math.floor((stopsAt - now) / MINUTE_MS));
  return {
    rental_id: rentalId,
    cost_so_far_usd: cents(costUsd),
    budget_usd: budgetUsd,
    budget_left_usd: cents(Math.max(0, budgetUsd - costUsd)),
    minutes_until_budget_ends_it: minutes,
    ...(now >= warnsAt
      ? {
          warning:
            `The budget ends this machine in ${minutes} ${minutes === 1 ? "minute" : "minutes"}, whatever runs on it, and its files are erased. ` +
            "Download every result now. If the work needs longer, ask for more with gpu_rental_extend.",
        }
      : {}),
  };
}
