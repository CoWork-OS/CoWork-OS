import { describeGoalCheck, GOAL_CHECK_HELP } from "../../../shared/goal-slash-command";
import type { PersistentTaskGoalConfig } from "../../../shared/types";

export function GoalEvidencePanel({ goal }: { goal: PersistentTaskGoalConfig }) {
  if (goal.status === "cleared") return null;
  const passed = goal.evidence?.filter((entry) => entry.passed).length ?? 0;
  const total = goal.checks?.length ?? 0;
  return (
    <details className="task-goal-evidence" open={goal.status === "paused"}>
      <summary>
        Goal {goal.status} · {total ? `${passed}/${total} checks passed` : "Add completion checks"}
      </summary>
      <p>{goal.objective}</p>
      {total ? (
        <ul>
          {goal.checks?.map((check, index) => {
            const result = goal.evidence?.[index];
            return (
              <li key={describeGoalCheck(check)}>
                <code>{describeGoalCheck(check)}</code>
                <div>
                  {result ? `${result.passed ? "Passed" : "Unmet"} · ${result.detail}` : "Pending"}
                  {result?.sha256 && (
                    <div>
                      SHA-256 <code>{result.sha256}</code>
                    </div>
                  )}
                  {result?.operationId && (
                    <div>
                      Operation <code>{result.operationId}</code>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>{GOAL_CHECK_HELP}</p>
      )}
      {goal.status === "paused" && (
        <p>
          Use <code>/goal checks</code> to replace the checks, then <code>/goal resume</code> to
          continue.
        </p>
      )}
    </details>
  );
}
