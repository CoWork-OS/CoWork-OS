import { getRetiredGroqModel } from "../../shared/groq-models";

interface RetiredGroqModelNoticeProps {
  model: string;
  onReplace: (replacement: string) => void;
}

/** Shown under the Groq model field while the chosen model is one Groq shut down. */
export function RetiredGroqModelNotice({ model, onReplace }: RetiredGroqModelNoticeProps) {
  const retired = getRetiredGroqModel(model);
  if (!retired) return null;
  return (
    <div role="status">
      <p className="settings-hint warning">
        {retired.enterpriseOnly
          ? `Groq shut this model down for free and developer accounts on ${retired.shutDownOn}. It works only with a Groq enterprise contract.`
          : `Groq shut this model down on ${retired.shutDownOn}.`}
      </p>
      <button
        type="button"
        className="button-small button-secondary"
        onClick={() => onReplace(retired.replacement)}
      >
        Use {retired.replacement}
      </button>
    </div>
  );
}
