import type { QuestionAnswer } from "../../utils/question-answers";
import "./question-answers-card.css";

/** An answered question card in the transcript: each question with the answer under it. */
export function QuestionAnswersCard({ answers }: { answers: readonly QuestionAnswer[] }) {
  return (
    <dl className="question-answers-card" aria-label="Your answers">
      {answers.map(({ question, answer }, index) => (
        <div className="question-answers-item" key={index}>
          <dt className="question-answers-question">{question}</dt>
          <dd className="question-answers-answer" data-skipped={answer ? undefined : "true"}>
            {answer || "Skipped"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
