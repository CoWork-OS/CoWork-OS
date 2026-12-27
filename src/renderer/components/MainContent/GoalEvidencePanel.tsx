import { useTranslation } from "../../i18n/useTranslation";
import { describeGoalCheck, GOAL_CHECK_HELP } from "../../../shared/goal-slash-command";
import type { PersistentTaskGoalConfig } from "../../../shared/types";

export function GoalEvidencePanel({ goal }: { goal: PersistentTaskGoalConfig }) {
  const { language, t } = useTranslation();

  if (goal.status === "cleared") return null;
  const passed = goal.evidence?.filter((entry) => entry.passed).length ?? 0;
  const total = goal.checks?.length ?? 0;
  return (
    <details className="task-goal-evidence" open={goal.status === "paused"}>
      <summary lang={language}>
        {t("conversationPanel.goalEvidence.goalPrefix")}
        {goal.status} ·{" "}
        {total
          ? t("conversationPanel.goalEvidence.checksPassed", { passed, total })
          : t("conversationPanel.goalEvidence.addChecks")}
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
                  {result
                    ? `${result.passed ? t("conversationPanel.goalEvidence.passed") : t("conversationPanel.goalEvidence.unmet")} · ${result.detail}`
                    : t("conversationPanel.goalEvidence.pending")}
                  {result?.sha256 && (
                    <div>
                      SHA-256 <code>{result.sha256}</code>
                    </div>
                  )}
                  {result?.operationId && (
                    <div>
                      {t("conversationPanel.goalEvidence.operation")}{" "}
                      <code>{result.operationId}</code>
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
        <p lang={language}>
          {t("conversationPanel.goalEvidence.usePrefix")}
          <code>/goal checks</code>
          {t("conversationPanel.goalEvidence.replaceChecks")}
          <code>/goal resume</code>
          {t("conversationPanel.goalEvidence.toContinue")}
        </p>
      )}
    </details>
  );
}
