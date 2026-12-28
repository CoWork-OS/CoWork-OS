import { useId } from "react";
import { Check } from "lucide-react";
import {
  CLAUDE_CODE_EFFORT_LABELS,
  CLAUDE_CODE_MODEL_LABELS,
  type ClaudeCodeOptions,
} from "../../shared/claude-code-runtime";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS } from "../../shared/types";
import { LLMProviderIcon } from "./llm-provider-icons";
import "./claude-code.css";

export interface ClaudeCodeChoice {
  chosen: boolean;
  /** Why it can't be chosen now; null when it can. */
  problem: string | null;
  onChoose: (chosen: boolean) => void;
  /** Opens the settings page where a problem can be solved. */
  onOpenSettings?: () => void;
  options: ClaudeCodeOptions;
  /** Rejects when a running session could not take the choice. */
  onOptionsChange: (options: ClaudeCodeOptions) => void | Promise<void>;
  /** Set for a session that already has messages; error is the last failed save. */
  session?: { error: string };
}

/** The row under the models: this session runs in the person's own Claude Code instead. */
export function ClaudeCodeOption({ choice }: { choice: ClaudeCodeChoice }) {
  const blocked = Boolean(choice.problem) && !choice.chosen;
  return (
    <button
      type="button"
      className={`claude-code-option${choice.chosen ? " selected" : ""}`}
      aria-pressed={choice.chosen}
      disabled={blocked && !choice.onOpenSettings}
      onClick={() => (blocked ? choice.onOpenSettings?.() : choice.onChoose(!choice.chosen))}
    >
      <LLMProviderIcon provider="claude-code" />
      <span className="claude-code-option-copy">
        <strong>Claude Code</strong>
        <span>
          {choice.problem ??
            "Run this session in the Claude Code installed on this computer, with its own sign-in."}
        </span>
      </span>
      {choice.chosen && <Check size={15} aria-hidden="true" />}
    </button>
  );
}

function OptionGroup<T extends string>({
  label,
  values,
  labels,
  value,
  onChange,
}: {
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}) {
  const name = useId();
  return (
    <fieldset className="claude-code-choice">
      <legend>{label}</legend>
      <div>
        {[undefined, ...values].map((item) => (
          <label key={item ?? "default"} className={item === value ? "selected" : undefined}>
            <input
              type="radio"
              name={name}
              checked={item === value}
              onChange={() => onChange(item)}
            />
            {item ? labels[item] : "Default"}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Which model Claude Code uses and how much it reasons. Default leaves it to its own settings. */
export function ClaudeCodeOptionsPicker({
  options,
  onChange,
}: {
  options: ClaudeCodeOptions;
  onChange: (options: ClaudeCodeOptions) => void;
}) {
  return (
    <div className="claude-code-options">
      <OptionGroup
        label="Model"
        values={CLAUDE_CODE_MODELS}
        labels={CLAUDE_CODE_MODEL_LABELS}
        value={options.model}
        onChange={(model) => onChange({ ...options, model })}
      />
      <OptionGroup
        label="Reasoning"
        values={CLAUDE_CODE_EFFORTS}
        labels={CLAUDE_CODE_EFFORT_LABELS}
        value={options.effort}
        onChange={(effort) => onChange({ ...options, effort })}
      />
      <p>Default follows your own Claude Code settings. Your plan decides which models work.</p>
    </div>
  );
}
