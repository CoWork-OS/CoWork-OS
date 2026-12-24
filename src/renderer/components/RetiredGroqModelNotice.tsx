import { getRetiredGroqModel } from "../../shared/groq-models";

interface RetiredGroqModelNoticeProps {
  /** The main model first, then the routing models. */
  models: Array<string | undefined>;
  onReplace: () => void;
}

/** Shown under the Groq model field while a chosen model is one Groq shut down. */
export function RetiredGroqModelNotice({ models, onReplace }: RetiredGroqModelNoticeProps) {
  const model = models.find((candidate) => getRetiredGroqModel(candidate));
  const retired = getRetiredGroqModel(model);
  if (!retired) return null;
  return (
    <div role="status">
      <p className="settings-hint warning">
        {retired.enterpriseOnly
          ? `Groq shut ${model} down for free and developer accounts on ${retired.shutDownOn}. It works only with a Groq enterprise contract.`
          : `Groq shut ${model} down on ${retired.shutDownOn}.`}
      </p>
      <button type="button" className="button-small button-secondary" onClick={onReplace}>
        Use {retired.replacement}
      </button>
    </div>
  );
}
