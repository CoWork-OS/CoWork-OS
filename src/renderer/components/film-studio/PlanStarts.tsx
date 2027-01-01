/**
 * The project's switch that lets messages of the crew start agents on the person's own sign-ins
 * and plans. Off by default. Only shown where it makes a difference: in a crew with such an agent,
 * or while it is on.
 */
import { runsOnPlan, STUDIO_LIMITS } from "../../../shared/studio";
import { handleNames } from "./crew-model";
import { InlineError, Switch } from "./primitives";
import type { ProjectPageContext } from "./studio-page";

export function PlanStarts({
  snapshot: { film, seats, planProviders },
  actions,
}: Pick<ProjectPageContext, "snapshot" | "actions">) {
  const onPlan = seats.filter((seat) => runsOnPlan(seat.runtime, planProviders));
  const on = film.planStarts === true;
  if (onPlan.length === 0 && !on) return null;
  const key = `film-plan-starts:${film.id}`;
  const error = actions.errorOf(key);
  const names = onPlan.length > 0 ? handleNames(onPlan) : "agents on your plans";
  return (
    <>
      <div className="fs-plan-starts">
        <Switch
          checked={on}
          pending={actions.isPending(key)}
          title="Only for this project. Pause crew holds these messages too."
          onChange={(next) =>
            void actions.request(key, "films.planStarts", { filmId: film.id, on: next })
          }
        >
          Messages start agents on your plans
        </Switch>
        <span className="fs-quiet">
          {on
            ? `Messages start ${names} without your click and use your plan, up to ${STUDIO_LIMITS.wakesPerHour} times an hour for each agent.`
            : `Messages to ${names} wait until you hand them over.`}
        </span>
      </div>
      {error && <InlineError onDismiss={() => actions.clearError(key)}>{error}</InlineError>}
    </>
  );
}
