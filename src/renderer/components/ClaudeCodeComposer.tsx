import { useCallback, useId, useRef, useState } from "react";
import { Check, ChevronDown, SquareTerminal } from "lucide-react";
import {
  CLAUDE_CODE_EFFORT_LABELS,
  CLAUDE_CODE_MODEL_LABELS,
  type ClaudeCodeOptions,
} from "../../shared/claude-code-runtime";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS } from "../../shared/types";
import { describeClaudeCodeOptions } from "../claude-code/options";
import { useDismissable } from "./calm/useDismissable";
import "./claude-code.css";

export interface ClaudeCodeChoice {
  chosen: boolean;
  /** Why it can't be chosen now; null when it can. */
  problem: string | null;
  onChoose: (chosen: boolean) => void;
  options: ClaudeCodeOptions;
  onOptionsChange: (options: ClaudeCodeOptions) => void;
}

/** The row under the models: this session runs in the person's own Claude Code instead. */
export function ClaudeCodeOption({ choice }: { choice: ClaudeCodeChoice }) {
  return (
    <button
      type="button"
      className={`claude-code-option${choice.chosen ? " selected" : ""}`}
      aria-pressed={choice.chosen}
      disabled={Boolean(choice.problem) && !choice.chosen}
      onClick={() => choice.onChoose(!choice.chosen)}
    >
      <SquareTerminal size={16} aria-hidden="true" />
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

/**
 * In place of the model menu: what runs this session, and with which model and reasoning. Its
 * plan limits are in the ring below.
 */
export function ClaudeCodeRuntimeChip({
  options,
  align,
  onChange,
}: {
  options: ClaudeCodeOptions;
  align: "left" | "right";
  /** Saves the choice for the next message; rejects when it could not be saved. */
  onChange: (options: ClaudeCodeOptions) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  /** What was just picked, until it is saved, so a second quick pick builds on the first. */
  const [draft, setDraft] = useState<ClaudeCodeOptions | null>(null);
  const shown = draft ?? options;
  const save = (next: ClaudeCodeOptions) => {
    setError("");
    setDraft(next);
    const settle = () => setDraft((current) => (current === next ? null : current));
    onChange(next).then(settle, () => {
      settle();
      setError("Could not save the choice. Try again.");
    });
  };
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(ref, open, close);
  const chosen = describeClaudeCodeOptions(shown);
  return (
    <div className="claude-code-popover-wrap" ref={ref}>
      <button
        type="button"
        className="claude-code-chip"
        title="This session runs in your own Claude Code. Choose its model and reasoning."
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setError("");
          setOpen(!open);
        }}
      >
        <SquareTerminal size={14} aria-hidden="true" />
        <span>Claude Code</span>
        {chosen && <span className="claude-code-chip-options">{chosen}</span>}
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div
          className={`claude-code-popover ${align}`}
          role="dialog"
          aria-label="Claude Code model and reasoning"
        >
          <ClaudeCodeOptionsPicker options={shown} onChange={save} />
          <p className="claude-code-popover-note">A change applies from your next message.</p>
          {error && (
            <p className="claude-code-warning" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
