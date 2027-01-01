import {
  isPlanMode,
  PLAN_MODE,
  type InteractionModeSelection,
} from "../../../shared/interaction-mode";

interface CalmModeToggleProps {
  selection: InteractionModeSelection;
  onChange: (selection: InteractionModeSelection) => void;
  disabled?: boolean;
}

const CHOICES: readonly { label: string; title: string; selection: InteractionModeSelection }[] = [
  {
    label: "Ask",
    title: "Discuss or draft using supplied content; no external actions",
    selection: { mode: "chat" },
  },
  {
    label: "Plan",
    title: "Get a plan first. Nothing is changed until you start the work",
    selection: PLAN_MODE,
  },
  {
    label: "Do",
    title: "Work on a task using the tools allowed by your access and approval settings",
    selection: { mode: "smart" },
  },
];

const nameOf = (selection: InteractionModeSelection): string =>
  selection.mode === "chat" ? "Ask" : isPlanMode(selection) ? "Plan" : "Do";

/** Conversation only ("Ask"), a plan that waits for a go-ahead ("Plan"), or the work ("Do"). */
export function CalmModeToggle({ selection, onChange, disabled }: CalmModeToggleProps) {
  const chosen = nameOf(selection);
  return (
    <div className="calm-segmented calm-mode-toggle" role="radiogroup" aria-label="Work mode">
      {CHOICES.map((choice) => (
        <button
          key={choice.label}
          type="button"
          role="radio"
          aria-checked={choice.label === chosen}
          className={choice.label === chosen ? "active" : ""}
          disabled={disabled}
          onClick={() => {
            if (choice.label !== chosen) onChange(choice.selection);
          }}
          title={choice.title}
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
